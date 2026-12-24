import './operational-surfaces.css';
import React, { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../../design-system/primitives';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import './transaction-workspace.css';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { formatFinancialAmount, formatMinorUnits } from '../../utils/financial-display';
import {
  FinanceOperationsApi,
  type TransactionJournalLink,
} from '../../services/finance-operations-api';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ValidationState,
} from '../../design-system/workflow-states';

const statusOf = (caught: unknown): number | undefined =>
  caught && typeof caught === 'object' && 'status' in caught
    ? Number((caught as { status?: unknown }).status)
    : undefined;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isMinor = (value: unknown): value is string =>
  typeof value === 'string' && /^-?\d+$/.test(value);

/**
 * The journal link is dereferenced (reversal kind, institution, totals) and its journal
 * can be opened, so it is verified against the traced transaction before rendering: a
 * link for another transaction, a journal returned despite a denied/no-journal outcome,
 * or a FOUND outcome with no journal is unverified, never shown as this trace's posting.
 */
function verifiedJournalLink(value: unknown, requestedId: string): TransactionJournalLink | null {
  if (!isRecord(value) || typeof value.message !== 'string') return null;
  if (
    value.outcome !== 'FOUND' &&
    value.outcome !== 'NO_JOURNAL_POSTED' &&
    value.outcome !== 'SOURCE_NOT_FOUND' &&
    value.outcome !== 'LEDGER_ACCESS_DENIED'
  )
    return null;
  if (value.ledgerAccess !== 'GRANTED' && value.ledgerAccess !== 'DENIED_LEDGER_VIEW') return null;
  const transaction = value.transaction;
  if (
    !isRecord(transaction) ||
    transaction.id !== requestedId ||
    typeof transaction.type !== 'string' ||
    (transaction.reference !== null && typeof transaction.reference !== 'string') ||
    typeof transaction.status !== 'string' ||
    typeof transaction.createdAt !== 'string'
  )
    return null;
  const journal = value.journal;
  if (value.outcome === 'FOUND' || value.ledgerAccess === 'GRANTED') {
    if (value.outcome !== 'FOUND' && journal !== null) return null;
  }
  if (value.ledgerAccess === 'DENIED_LEDGER_VIEW') {
    if (value.outcome !== 'LEDGER_ACCESS_DENIED' || journal !== null) return null;
  }
  if (value.outcome === 'FOUND') {
    if (!isRecord(journal)) return null;
    const institution = journal.institution;
    const reversal = journal.reversal;
    if (
      typeof journal.id !== 'string' ||
      !journal.id ||
      (journal.reference !== null && typeof journal.reference !== 'string') ||
      typeof journal.status !== 'string' ||
      typeof journal.currency !== 'string' ||
      !isMinor(journal.totalMinor) ||
      (institution !== null &&
        (!isRecord(institution) ||
          typeof institution.name !== 'string' ||
          typeof institution.code !== 'string')) ||
      !isRecord(reversal) ||
      typeof reversal.kind !== 'string'
    )
      return null;
  } else if (journal !== null) {
    return null;
  }
  return value as unknown as TransactionJournalLink;
}

interface TransactionDetail {
  id: string;
  status: string;
  currency: string;
  amountMinor: string;
  reference?: string;
  narration?: string;
  walletId?: string;
  sourceWalletId?: string;
  destinationWalletId?: string;
  createdAt: string;
  completedAt?: string;
  failureReason?: string;
  failureCode?: string;
  failureMessage?: string;
  paymentReference?: string;
  journalId?: string | null;
  journalReference?: string | null;
}

interface FeeResult {
  paymentType: string;
  currency: string;
  amountMinor: string;
  feeMinor: string;
  vatMinor: string;
  totalMinor: string;
}

interface CustomerTransaction {
  id: string;
  type: string;
  status: string;
  amountMinor: string;
  currency: string;
  direction: string;
  createdAt: string;
  completedAt: string | null;
  reference: string | null;
  narration: string | null;
  feeMinor: string;
}

interface CustomerTransactionHistoryResponse {
  items: CustomerTransaction[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
  };
}

interface TransactionObservabilityProps {
  initialType?: string;
  initialCustomerId?: string;
  /** Deep link from a ledger journal or reconciliation break: trace this transaction on open. */
  initialTransactionId?: string;
  onBackToCustomer?: () => void;
  /** Navigate to the ledger journal record that recorded this transaction. */
  onOpenJournal?: (journalId: string) => void;
  /** F03/F04/F19: hand this record's context to the Support workspace. */
  onOpenSupport?: (context: { customerId?: string; agentId?: string; reference?: string }) => void;
  /** F04: open the recorded customer's activity from a withdrawal trace. */
  onOpenCustomerActivity?: (customerId: string) => void;
  /** F19: return from a failed-transfer investigation to the reconciliation desk. */
  onBackToReconciliation?: () => void;
  /** Navigates to a permitted workspace; supplied by the Finance shell. */
  onNavigate?: (view: 'customers' | 'agents') => void;
  /** Switches the same Finance workspace to its Transaction History list. */
  onOpenHistory?: () => void;
}

/** Convert naira to kobo exactly, without binary floating-point rounding. */
function parseNaira(value: string, label: string): string {
  if (value.trim().length > 40) throw new Error(`${label} exceeds supported integer limits.`);
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match)
    throw new Error(`${label} must be a non-negative amount with at most two decimal places.`);
  return (BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'))).toString();
}

export const TransactionObservabilityScreen: React.FC<TransactionObservabilityProps> = ({
  initialType,
  initialCustomerId,
  initialTransactionId,
  onBackToCustomer,
  onOpenJournal,
  onOpenSupport,
  onOpenCustomerActivity,
  onBackToReconciliation,
  onOpenHistory,
  onNavigate,
}) => {
  const { principal, sessionId } = useAuthStore();
  const canViewGlobalTransactions = principal?.scopes.includes('transaction.view') ?? false;
  const canViewCustomerTransactions =
    principal?.scopes.includes('customer.view_transactions') ?? false;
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
    initialType,
    initialCustomerId,
    initialTransactionId,
  ]);
  const canSimulate = canViewGlobalTransactions && !principal?.readOnlyPrincipal;
  const canViewCustomerDirectory = principal?.scopes.includes('customer.view') ?? false;
  const canViewAgentDirectory = principal?.scopes.includes('agent.view') ?? false;
  return (
    <TransactionWorkspace
      key={key}
      initialType={initialType}
      initialCustomerId={initialCustomerId}
      initialTransactionId={initialTransactionId}
      onBackToCustomer={onBackToCustomer}
      onOpenJournal={onOpenJournal}
      onOpenSupport={onOpenSupport}
      onOpenCustomerActivity={onOpenCustomerActivity}
      onBackToReconciliation={onBackToReconciliation}
      onNavigate={onNavigate}
      onOpenHistory={onOpenHistory}
      canViewCustomerDirectory={canViewCustomerDirectory}
      canViewAgentDirectory={canViewAgentDirectory}
      canSimulate={canSimulate}
      canViewGlobalTransactions={canViewGlobalTransactions}
      canViewCustomerTransactions={canViewCustomerTransactions}
    />
  );
};
const TransactionWorkspace: React.FC<
  TransactionObservabilityProps & {
    canViewGlobalTransactions: boolean;
    canViewCustomerTransactions: boolean;
    canViewCustomerDirectory: boolean;
    canViewAgentDirectory: boolean;
    canSimulate: boolean;
  }
> = ({
  initialType,
  initialCustomerId,
  initialTransactionId,
  onBackToCustomer,
  onOpenJournal,
  onOpenSupport,
  onOpenCustomerActivity,
  onBackToReconciliation,
  onNavigate,
  onOpenHistory,
  canViewCustomerDirectory,
  canViewAgentDirectory,
  canViewGlobalTransactions,
  canViewCustomerTransactions,
  canSimulate,
}) => {
  const traceGeneration = useRef(0);
  const feeGeneration = useRef(0);
  const traceLock = useRef(false);
  const feeLock = useRef(false);
  useEffect(
    () => () => {
      traceGeneration.current += 1;
      feeGeneration.current += 1;
    },
    [],
  );
  const isCustomerHistoryView = Boolean(initialCustomerId) && canViewCustomerTransactions;
  const [searchTxId, setSearchTxId] = useState('');
  const [txType, setTxType] = useState<'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER'>(
    (initialType as any) || 'TRANSFER',
  );
  const [txDetail, setTxDetail] = useState<TransactionDetail | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState('');
  const [txDenied, setTxDenied] = useState(false);
  const [txValidation, setTxValidation] = useState('');
  const [lastTrace, setLastTrace] = useState<{
    id: string;
    type: 'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER';
    request: number;
  } | null>(null);
  const [journalLink, setJournalLink] = useState<TransactionJournalLink | null>(null);
  const [journalLinkError, setJournalLinkError] = useState('');
  const [journalLinkLoading, setJournalLinkLoading] = useState(false);
  const journalLinkGeneration = useRef(0);

  // Fee Simulator State
  const [amountStr, setAmountStr] = useState('1000');
  const [flatFeeStr, setFlatFeeStr] = useState('50');
  const [percentBpsStr, setPercentBpsStr] = useState('100'); // 1.00%
  const [vatBpsStr, setVatBpsStr] = useState('750'); // 7.50% VAT
  const [feeResult, setFeeResult] = useState<FeeResult | null>(null);
  const [feeError, setFeeError] = useState('');
  const [feeValidation, setFeeValidation] = useState('');
  const [feeLoading, setFeeLoading] = useState(false);

  // Customer 360° uses the implemented customer-scoped unified history endpoint; a customer UUID
  // is never treated as a transaction UUID.
  const [historyItems, setHistoryItems] = useState<CustomerTransaction[]>([]);
  const [selectedHistory, setSelectedHistory] = useState<CustomerTransaction | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyType, setHistoryType] = useState('');
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyTotalPages, setHistoryTotalPages] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyDenied, setHistoryDenied] = useState(false);
  const [historyReload, setHistoryReload] = useState(0);

  useEffect(() => {
    if (!isCustomerHistoryView || !initialCustomerId) return;
    let active = true;
    const params = new URLSearchParams({ page: String(historyPage), limit: '20' });
    if (historyType) params.set('type', historyType);
    setSelectedHistory(null);
    setHistoryLoading(true);
    setHistoryError('');
    setHistoryDenied(false);
    setHistoryItems([]);
    setHistoryTotal(0);
    setHistoryTotalPages(0);
    ApiClient.get<CustomerTransactionHistoryResponse>(
      `/internal/customers/${encodeURIComponent(initialCustomerId)}/transactions?${params.toString()}`,
    )
      .then((response) => {
        if (!active) return;
        if (
          !Array.isArray(response?.items) ||
          response.items.some(
            (item) =>
              !item ||
              typeof item.id !== 'string' ||
              typeof item.type !== 'string' ||
              typeof item.status !== 'string' ||
              typeof item.direction !== 'string' ||
              typeof item.currency !== 'string' ||
              typeof item.amountMinor !== 'string' ||
              !/^-?\d+$/.test(item.amountMinor) ||
              typeof item.createdAt !== 'string',
          ) ||
          !response?.pagination ||
          !Number.isSafeInteger(response.pagination.total) ||
          response.pagination.total < 0 ||
          response.pagination.page !== historyPage ||
          response.pagination.limit !== 20 ||
          response.items.length > response.pagination.limit ||
          !Number.isSafeInteger(response.pagination.totalPages) ||
          response.pagination.totalPages !==
            Math.ceil(response.pagination.total / response.pagination.limit) ||
          response.pagination.hasNextPage !== historyPage < response.pagination.totalPages ||
          (historyType && response.items.some((item) => item.type !== historyType))
        ) {
          throw new Error('Transaction history returned an invalid response.');
        }
        setHistoryItems(response.items);
        setHistoryTotal(response?.pagination?.total ?? 0);
        setHistoryTotalPages(response?.pagination?.totalPages ?? 0);
      })
      .catch((err: any) => {
        if (!active) return;
        setHistoryDenied(statusOf(err) === 403);
        setHistoryError(err?.message || 'Failed to load customer transaction history.');
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isCustomerHistoryView, initialCustomerId, historyPage, historyType, historyReload]);

  /** Resolve the ledger journal that recorded this transaction, via the server's read model. */
  const loadJournalLink = async (transactionId: string, type: string, request: number) => {
    const linkRequest = ++journalLinkGeneration.current;
    setJournalLinkLoading(true);
    setJournalLinkError('');
    try {
      const raw = await FinanceOperationsApi.transactionJournal(transactionId, type);
      if (linkRequest !== journalLinkGeneration.current || request !== traceGeneration.current)
        return;
      const link = verifiedJournalLink(raw, transactionId);
      if (!link) throw new Error('Ledger posting link returned an unverified record.');
      setJournalLink(link);
    } catch (err: any) {
      if (linkRequest === journalLinkGeneration.current && request === traceGeneration.current)
        setJournalLinkError(
          err?.message || 'Ledger posting link is unavailable for this transaction.',
        );
    } finally {
      if (linkRequest === journalLinkGeneration.current) setJournalLinkLoading(false);
    }
  };

  const traceTransaction = async (rawId: string, type: typeof txType) => {
    if (!canViewGlobalTransactions || traceLock.current) return;
    if (!rawId.trim()) {
      setTxValidation('Transaction ID (UUID) is required');
      return;
    }
    traceLock.current = true;
    const request = ++traceGeneration.current;
    const requestedId = rawId.trim();
    setTxError('');
    setTxDenied(false);
    setTxValidation('');
    setTxDetail(null);
    setJournalLink(null);
    setJournalLinkError('');
    setTxLoading(true);

    try {
      let endpoint = '';
      if (type === 'DEPOSIT') endpoint = `/deposits/${encodeURIComponent(requestedId)}`;
      else if (type === 'WITHDRAWAL') endpoint = `/withdrawals/${encodeURIComponent(requestedId)}`;
      else endpoint = `/transfers/${encodeURIComponent(requestedId)}`;

      const res = await ApiClient.get<TransactionDetail>(endpoint);
      if (request !== traceGeneration.current) return;
      if (
        !res ||
        res.id !== requestedId ||
        typeof res.status !== 'string' ||
        typeof res.currency !== 'string' ||
        typeof res.amountMinor !== 'string' ||
        !/^-?\d+$/.test(res.amountMinor) ||
        typeof res.createdAt !== 'string'
      )
        throw new Error('Transaction lookup returned an invalid or mismatched record.');
      setTxDetail(res);
      setLastTrace({ id: requestedId, type, request });
      void loadJournalLink(requestedId, type, request);
    } catch (err: any) {
      if (request === traceGeneration.current) {
        setTxDenied(statusOf(err) === 403);
        setLastTrace({ id: requestedId, type, request });
        setTxError(err?.message || 'Transaction record not found.');
      }
    } finally {
      traceLock.current = false;
      if (request === traceGeneration.current) setTxLoading(false);
    }
  };

  const handleSearchTx = async (e: React.FormEvent) => {
    e.preventDefault();
    await traceTransaction(searchTxId, txType);
  };

  const autoTraced = useRef(false);
  useEffect(() => {
    if (autoTraced.current || !initialTransactionId || !canViewGlobalTransactions) return;
    autoTraced.current = true;
    setSearchTxId(initialTransactionId);
    void traceTransaction(initialTransactionId, txType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewGlobalTransactions, initialTransactionId]);

  const handleCalculateFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSimulate || feeLock.current) return;
    feeLock.current = true;
    const request = ++feeGeneration.current;
    setFeeError('');
    setFeeValidation('');
    setFeeResult(null);
    setFeeLoading(true);

    let amountMinor: string;
    let flatFeeMinor: string;
    let expectedFee: bigint;
    let expectedVat: bigint;
    let expectedTotal: bigint;
    try {
      amountMinor = parseNaira(amountStr, 'Transaction amount');
      flatFeeMinor = parseNaira(flatFeeStr, 'Flat fee');
      if (BigInt(amountMinor) <= 0n)
        throw new Error('Transaction amount must be greater than zero.');
      if (!/^\d+$/.test(percentBpsStr.trim()) || !/^\d+$/.test(vatBpsStr.trim()))
        throw new Error('Fee and VAT basis points must be non-negative whole numbers.');

      const max = 9223372036854775807n;
      if (
        [amountMinor, flatFeeMinor, percentBpsStr.trim(), vatBpsStr.trim()].some(
          (value) => value.length > 40 || BigInt(value) > max,
        )
      )
        throw new Error('Simulation values exceed supported integer limits.');
      expectedFee =
        BigInt(flatFeeMinor) + (BigInt(amountMinor) * BigInt(percentBpsStr.trim())) / 10000n;
      expectedVat = (expectedFee * BigInt(vatBpsStr.trim())) / 10000n;
      expectedTotal = BigInt(amountMinor) + expectedFee + expectedVat;
      if (expectedTotal > max)
        throw new Error('Simulation total exceeds supported integer limits.');
    } catch (err: any) {
      feeLock.current = false;
      if (request === feeGeneration.current) {
        setFeeValidation(err?.message || 'Check the simulation values and submit again.');
        setFeeLoading(false);
      }
      return;
    }
    try {
      // POST /fees/calculate
      const res = await ApiClient.post<FeeResult>('/fees/calculate', {
        amountMinor,
        currency: 'NGN',
        paymentType: 'VIRTUAL_ACCOUNT',
        flatFeeMinor,
        percentageBps: percentBpsStr,
        vatBps: vatBpsStr,
      });
      if (request !== feeGeneration.current) return;
      if (
        !res ||
        res.currency !== 'NGN' ||
        res.paymentType !== 'VIRTUAL_ACCOUNT' ||
        res.amountMinor !== amountMinor ||
        ![res.feeMinor, res.vatMinor, res.totalMinor].every(
          (value) => typeof value === 'string' && /^\d+$/.test(value) && value.length <= 40,
        ) ||
        BigInt(res.feeMinor) !== expectedFee ||
        BigInt(res.vatMinor) !== expectedVat ||
        BigInt(res.totalMinor) !== expectedTotal
      )
        throw new Error('Fee simulation returned an invalid or inconsistent result.');
      setFeeResult(res);
    } catch (err: any) {
      if (request === feeGeneration.current) setFeeError(err?.message || 'Fee calculation failed.');
    } finally {
      feeLock.current = false;
      if (request === feeGeneration.current) setFeeLoading(false);
    }
  };

  if (initialCustomerId ? !canViewCustomerTransactions : !canViewGlobalTransactions) {
    return (
      <div className="mn-operational" style={styles.container}>
        <DeniedState
          description={
            initialCustomerId
              ? 'Customer transaction history requires customer.view_transactions.'
              : 'Transaction tracing requires transaction.view.'
          }
          requiredFunction={initialCustomerId ? 'customer.view_transactions' : 'transaction.view'}
        />
      </div>
    );
  }

  return (
    <div className="mn-operational mn-transactions" style={styles.container}>
      {/*
        Approved frame F01. Two modes share this screen and only the investigative one is the frame's
        subject, so the crumb and framing are conditional: customer history arrived from a customer
        record and already knows its subject, while F01 is about starting an investigation when you
        have a person, an Agent, or one exact reference — and nothing else.
      */}
      <PageHeader
        breadcrumb={
          isCustomerHistoryView
            ? ['Customers', 'Customer transaction history']
            : ['Finance', 'Transaction investigation']
        }
        eyebrow={isCustomerHistoryView ? 'Transactions and finance' : undefined}
        title={isCustomerHistoryView ? 'Customer transaction history' : 'Transaction investigation'}
        description={
          isCustomerHistoryView
            ? 'Read-only, customer-scoped transaction history from the existing unified history service.'
            : 'Start from a customer/Agent record or an exact known transaction reference.'
        }
        actions={
          isCustomerHistoryView && onBackToCustomer ? (
            <button type="button" style={styles.backButton} onClick={onBackToCustomer}>
              ← Back to Customer 360°
            </button>
          ) : undefined
        }
      />

      {isCustomerHistoryView && (
        <section
          className="mn-transactions__history"
          style={styles.historySection}
          aria-label="Customer transaction history"
        >
          <div className="mn-transactions__history-header" style={styles.historyHeader}>
            <div>
              <h2 style={styles.sectionTitle}>Transactions for Customer</h2>
              <p style={styles.historyCustomer}>
                Customer ID: <code>{initialCustomerId}</code>
              </p>
            </div>
            <label style={styles.historyFilterLabel}>
              Type
              <select
                style={styles.historyFilter}
                value={historyType}
                onChange={(event) => {
                  setSelectedHistory(null);
                  setHistoryType(event.target.value);
                  setHistoryPage(1);
                }}
              >
                <option value="">All transaction types</option>
                <option value="WALLET_TRANSFER">Wallet transfer</option>
                <option value="CASH_IN">Cash-in</option>
                <option value="CASH_OUT">Cash-out</option>
                <option value="CASH_TO_CASH">Cash-to-cash</option>
                <option value="FUNDING">Funding</option>
              </select>
            </label>
          </div>
          {historyError && historyDenied ? (
            <DeniedState
              title="Customer transaction history access is not granted"
              description={historyError}
            />
          ) : historyError ? (
            <ErrorState
              description={historyError}
              onRetry={() => setHistoryReload((value) => value + 1)}
              retryLabel="Reload transaction history"
            />
          ) : null}
          {historyLoading ? (
            <LoadingState label="Loading transaction history…" rows={3} />
          ) : historyError ? null : historyItems.length === 0 ? (
            <EmptyState
              title={
                historyTotal > 0
                  ? 'No transactions on this page. Return to an earlier page.'
                  : 'No transactions found for this customer and type filter.'
              }
              description="The customer transaction history read succeeded and returned no transactions for this page."
              appliedFilters={[
                historyType ? `Type: ${historyType}` : 'All transaction types',
                `Page ${historyPage}`,
              ]}
            />
          ) : (
            <div
              style={styles.historyTableWrap}
              role="region"
              aria-label="Customer transaction history table"
              tabIndex={0}
            >
              <table style={styles.historyTable}>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Direction</th>
                    <th>Amount</th>
                    <th>Reference</th>
                    <th>Created</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {historyItems.map((item) => (
                    <tr key={item.id}>
                      <td>{item.type}</td>
                      <td>{item.status}</td>
                      <td>{item.direction}</td>
                      <td>{formatMinorUnits(item.amountMinor, item.currency)}</td>
                      <td>{item.reference || '—'}</td>
                      <td>{new Date(item.createdAt).toLocaleString()}</td>
                      <td>
                        <button
                          type="button"
                          className="mn-transactions__detail-button"
                          aria-label={`View transaction ${item.id}`}
                          onClick={() => setSelectedHistory(item)}
                        >
                          View details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!historyLoading && !historyError && (
            <div style={styles.historyPager}>
              <span>
                {historyTotal} transaction{historyTotal === 1 ? '' : 's'} · Page {historyPage}
                {historyTotalPages ? ` of ${historyTotalPages}` : ''}
              </span>
              <button
                type="button"
                style={styles.historyPageButton}
                disabled={historyPage <= 1 || historyLoading}
                onClick={() => {
                  setSelectedHistory(null);
                  setHistoryPage((page) => Math.max(1, page - 1));
                }}
              >
                Previous
              </button>
              <button
                type="button"
                style={styles.historyPageButton}
                disabled={historyPage >= historyTotalPages || historyLoading}
                onClick={() => {
                  setSelectedHistory(null);
                  setHistoryPage((page) => page + 1);
                }}
              >
                Next
              </button>
            </div>
          )}
        </section>
      )}

      {(canViewGlobalTransactions || !isCustomerHistoryView) && (
        <div style={styles.splitLayout}>
          {canViewGlobalTransactions && (
            <section
              className="mn-transactions__panel mn-transactions__panel--origin"
              style={styles.leftSection}
              aria-label="Find the originating record"
            >
              <h2 style={styles.sectionTitle}>Find the originating record</h2>
              <p className="mn-transactions__field-label" id="originating-record-label">
                Customer or Agent
              </p>
              <p className="mn-transactions__description">
                Choose from an authorized directory. Directory entries appear only for principals
                with the matching read scope.
              </p>
              {/*
                The callout moved here from the page header. The operative sentence still leads.
                Directory entries appear only for principals with the matching read scope, and only
                where a navigation handler is supplied. Nothing here widens lookup scope.
              */}
              <div style={styles.originButtons}>
                {onOpenHistory && (
                  <button type="button" className="mn-transactions__origin-btn" onClick={onOpenHistory}>
                    Open Transaction History
                  </button>
                )}
                {onNavigate && canViewCustomerDirectory && (
                  <button
                    type="button"
                    className="mn-transactions__origin-btn"
                    onClick={() => onNavigate('customers')}
                  >
                    Customer directory
                  </button>
                )}
                {onNavigate && canViewAgentDirectory && (
                  <button
                    type="button"
                    className="mn-transactions__origin-btn"
                    onClick={() => onNavigate('agents')}
                  >
                    Agent directory
                  </button>
                )}
              </div>
              <div className="mn-transactions__callout" role="note">
                <strong>No global listing promised</strong>
                <p>
                  The historical transfer API exposes exact lookup, not a general transaction
                  directory. Transaction History lists transactions in your authorised scope,
                  filtered by type, status, date or exact reference. Customer and Agent records
                  list their own transactions.
                </p>
              </div>
            </section>
          )}

          {/* Exact transaction lookup */}
          {canViewGlobalTransactions && (
            <section
              className="mn-transactions__panel mn-transactions__panel--exact"
              style={styles.leftSection}
              aria-label="Exact transaction lookup"
            >
              <h2 style={styles.sectionTitle}>Exact transaction lookup</h2>

              <div style={styles.inputGroup}>
                <label htmlFor="transaction-type" style={styles.label}>
                  Transaction type
                </label>
                <select
                  id="transaction-type"
                  className="mn-transactions__type-select"
                  value={txType}
                  disabled={txLoading}
                  onChange={(event) => {
                    setTxType(event.target.value as typeof txType);
                    setTxDetail(null);
                    setTxError('');
                    setTxDenied(false);
                    setTxValidation('');
                  }}
                >
                  <option value="TRANSFER">Wallet transfer</option>
                  <option value="DEPOSIT">Deposit</option>
                  <option value="WITHDRAWAL">Withdrawal</option>
                </select>
              </div>
              <p className="mn-transactions__description">
                Use this only when you already hold the exact transaction UUID, for example from a
                receipt, ticket or journal link. The type selects the matching trace endpoint.
              </p>
              <form onSubmit={handleSearchTx} style={styles.searchForm}>
                <div style={styles.grid}>
                  <div style={styles.inputGroup}>
                    <label htmlFor="transaction-id" style={styles.label}>
                      Exact transaction identifier (UUID)
                    </label>
                    <div className="mn-transactions__lookup-stack">
                      <input
                        id="transaction-id"
                        type="text"
                        style={styles.input}
                        placeholder="Selected record identifier · carried from activity"
                        value={searchTxId}
                        onChange={(e) => {
                          setSearchTxId(e.target.value);
                          setTxDetail(null);
                          setTxError('');
                          setTxDenied(false);
                          setTxValidation('');
                        }}
                        disabled={txLoading}
                      />
                      <button type="submit" disabled={txLoading} style={styles.searchBtn}>
                        {txLoading ? 'Inspecting...' : 'Inspect known transaction'}
                      </button>
                    </div>
                  </div>
                </div>
              </form>
              {!txDetail && (
                <details className="mn-transactions__technical">
                  <summary>Technical identifiers &amp; request context</summary>
                  <p>
                    No transaction has been inspected yet, so there is no request context to show.
                    The exact identifier is sent only to the trace endpoint for the selected type.
                  </p>
                </details>
              )}

              {txValidation && (
                <ValidationState
                  issues={[
                    {
                      field: 'Transaction ID (UUID)',
                      message: txValidation,
                      fieldId: 'transaction-id',
                    },
                  ]}
                />
              )}
              {txLoading && <LoadingState label="Inspecting transaction…" rows={2} />}
              {txError && txDenied ? (
                <DeniedState
                  title="Transaction trace access is not granted"
                  description={txError}
                />
              ) : txError ? (
                <ErrorState
                  description={txError}
                  onRetry={
                    lastTrace
                      ? () => void traceTransaction(lastTrace.id, lastTrace.type)
                      : undefined
                  }
                  retryLabel="Inspect transaction again"
                />
              ) : null}

              {txDetail && (
                <div style={styles.txCard} data-testid="transaction-trace-card">
                  {/*
                    F02 / F03 / F04 / F19. The recorded-state card leads with what the service
                    actually knows: recorded status, the provider outcome (which is NOT inferred
                    from elapsed time), and the linked journal only when one was returned.
                    Identifiers and request plumbing move into the collapsible technical block so
                    the operator reads the state before the database record.
                  */}
                  {txDetail.status === 'FAILED' && (
                    <div style={styles.failBanner} role="status" data-testid="trace-failure-banner">
                      <div>
                        <strong>
                          Failed {txType === 'TRANSFER' ? 'wallet transfer' : txType.toLowerCase()}
                        </strong>
                        <span style={styles.failBannerRef}>
                          {' '}
                          · {txDetail.paymentReference || txDetail.reference || txType}
                        </span>
                      </div>
                      <span style={styles.failedPill}>Failed</span>
                    </div>
                  )}
                  <p style={styles.txEyebrow}>{txType} Detail View</p>
                  <h4 style={styles.txTitle}>
                    {txType === 'DEPOSIT'
                      ? 'Deposit trace'
                      : txType === 'WITHDRAWAL'
                        ? 'Withdrawal trace'
                        : 'Wallet transfer'}
                    {txDetail.paymentReference || txDetail.reference
                      ? ` · ${txDetail.paymentReference || txDetail.reference}`
                      : ''}
                  </h4>

                  <dl style={styles.traceRows}>
                    <div style={styles.traceRow}>
                      <dt style={styles.traceLabel}>Amount</dt>
                      <dd style={styles.traceValue}>
                        {formatFinancialAmount(txDetail.amountMinor, txDetail.currency)}
                      </dd>
                    </div>
                    <div style={styles.traceRow}>
                      <dt style={styles.traceLabel}>Recorded status</dt>
                      <dd style={styles.traceValue}>
                        <span
                          style={
                            txDetail.status === 'SUCCESS' || txDetail.status === 'COMPLETED'
                              ? styles.successStatus
                              : txDetail.status === 'FAILED' || txDetail.status === 'CANCELLED'
                                ? styles.failedStatus
                                : styles.pendingStatus
                          }
                        >
                          {txDetail.status}
                        </span>
                      </dd>
                    </div>
                    {(txType === 'DEPOSIT' || txType === 'WITHDRAWAL') && (
                      <div style={styles.traceRow}>
                        <dt style={styles.traceLabel}>Provider outcome</dt>
                        <dd style={styles.traceValue}>
                          {txDetail.status === 'PENDING' || txDetail.status === 'PROCESSING'
                            ? 'Not yet confirmed'
                            : 'Recorded by the service · not independently confirmed here'}
                        </dd>
                      </div>
                    )}
                    {txType === 'TRANSFER' && (
                      <div style={styles.traceRow}>
                        <dt style={styles.traceLabel}>Created</dt>
                        <dd style={styles.traceValue}>
                          {new Date(txDetail.createdAt).toLocaleString()}
                        </dd>
                      </div>
                    )}
                    {txDetail.status === 'FAILED' && (
                      <div style={styles.traceRow}>
                        <dt style={styles.traceLabel}>Failure reason</dt>
                        <dd
                          style={{
                            ...styles.traceValue,
                            color: 'var(--mn-status-danger, #b3261e)',
                          }}
                        >
                          {txDetail.failureReason ||
                            txDetail.failureMessage ||
                            txDetail.failureCode ||
                            'Not recorded'}
                        </dd>
                      </div>
                    )}
                    <div style={styles.traceRow}>
                      <dt style={styles.traceLabel}>Linked journal</dt>
                      <dd style={styles.traceValue} data-testid="trace-linked-journal">
                        {journalLinkLoading
                          ? 'Resolving the ledger journal…'
                          : journalLink?.journal
                            ? journalLink.journal.reference || journalLink.journal.id
                            : journalLink
                              ? journalLink.outcome === 'NO_JOURNAL_POSTED'
                                ? 'No journal returned'
                                : journalLink.outcome === 'LEDGER_ACCESS_DENIED' ||
                                    journalLink.ledgerAccess === 'DENIED_LEDGER_VIEW'
                                  ? 'Withheld — ledger.view is not granted'
                                  : 'Only if returned'
                              : journalLinkError
                                ? 'Unavailable'
                                : 'Only if returned'}
                      </dd>
                    </div>
                  </dl>

                  <details style={styles.techDetails}>
                    <summary style={styles.techSummary}>
                      Technical identifiers &amp; request context
                    </summary>
                    <div style={styles.txMetaGrid}>
                      <p style={styles.metaItem}>
                        <strong>ID:</strong> {txDetail.id}
                      </p>
                      <p style={styles.metaItem}>
                        <strong>Reference:</strong> {txDetail.reference || 'N/A'}
                      </p>
                      {txDetail.walletId && (
                        <p style={styles.metaItem}>
                          <strong>Wallet:</strong> {txDetail.walletId}
                        </p>
                      )}
                      {txDetail.sourceWalletId && (
                        <p style={styles.metaItem}>
                          <strong>Source Wallet:</strong> {txDetail.sourceWalletId}
                        </p>
                      )}
                      {txDetail.destinationWalletId && (
                        <p style={styles.metaItem}>
                          <strong>Dest Wallet:</strong> {txDetail.destinationWalletId}
                        </p>
                      )}
                      <p style={styles.metaItem}>
                        <strong>Created:</strong> {new Date(txDetail.createdAt).toLocaleString()}
                      </p>
                      {txDetail.completedAt && (
                        <p style={styles.metaItem}>
                          <strong>Completed:</strong>{' '}
                          {new Date(txDetail.completedAt).toLocaleString()}
                        </p>
                      )}
                    </div>
                  </details>

                  <div style={styles.journalLinkBox} data-testid="transaction-journal-link">
                    <p style={styles.journalLinkHead}>Ledger posting</p>
                    {journalLinkLoading && (
                      <LoadingState label="Resolving the ledger journal…" rows={1} />
                    )}
                    {journalLinkError && (
                      <div data-testid="transaction-journal-error">
                        <ErrorState
                          description={journalLinkError}
                          onRetry={
                            lastTrace
                              ? () =>
                                  void loadJournalLink(
                                    lastTrace.id,
                                    lastTrace.type,
                                    lastTrace.request,
                                  )
                              : undefined
                          }
                          retryLabel="Reload ledger posting"
                        />
                      </div>
                    )}
                    {journalLink && (
                      <>
                        <p
                          style={styles.journalLinkText}
                          data-testid="transaction-journal-status"
                          role="status"
                        >
                          <strong>{journalLink.outcome}</strong> — {journalLink.message}
                        </p>
                        {journalLink.journal && (
                          <div style={styles.journalLinkMeta}>
                            <p style={styles.metaItem}>
                              <strong>Journal:</strong>{' '}
                              <code>{journalLink.journal.reference || journalLink.journal.id}</code>
                            </p>
                            <p style={styles.metaItem}>
                              <strong>Institution:</strong>{' '}
                              {journalLink.journal.institution
                                ? `${journalLink.journal.institution.name} (${journalLink.journal.institution.code})`
                                : 'Unattributed legacy journal'}
                            </p>
                            <p style={styles.metaItem}>
                              <strong>Amount:</strong>{' '}
                              {formatFinancialAmount(
                                journalLink.journal.totalMinor,
                                journalLink.journal.currency,
                              )}
                            </p>
                            <p style={styles.metaItem}>
                              <strong>Journal status:</strong> {journalLink.journal.status}{' '}
                              {journalLink.journal.reversal.kind !== 'NORMAL' &&
                                `· ${journalLink.journal.reversal.kind.replace(/_/g, ' ').toLowerCase()}`}
                            </p>
                            <button
                              type="button"
                              data-testid="open-journal-record"
                              style={styles.searchBtn}
                              disabled={!onOpenJournal}
                              onClick={() => {
                                if (journalLink.journal && onOpenJournal)
                                  onOpenJournal(journalLink.journal.id);
                              }}
                            >
                              Open journal record
                            </button>
                          </div>
                        )}
                        {journalLink.ledgerAccess === 'DENIED_LEDGER_VIEW' && (
                          <p style={styles.journalLinkText}>
                            Your principal lacks <code>ledger.view</code>, so the journal itself is
                            withheld. This is not evidence that no posting exists.
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {/*
                    F02 trace events / F03+F04 next-action guidance / F19 failure callout.
                    Each is derived only from the recorded timestamps and journal link — nothing is
                    inferred from elapsed time.
                  */}
                  {txDetail.status !== 'FAILED' && (
                    <div style={styles.traceEvents} aria-label="Trace events">
                      <p style={styles.journalLinkHead}>Trace events</p>
                      <ol style={styles.traceEventList}>
                        <li style={styles.traceEvent}>
                          <strong>Request accepted</strong>
                          <span>{new Date(txDetail.createdAt).toLocaleString()}</span>
                        </li>
                        {journalLink?.journal && (
                          <li style={styles.traceEvent}>
                            <strong>Posted</strong>
                            <span>
                              Journal linked by the service ·{' '}
                              <code>{journalLink.journal.reference || journalLink.journal.id}</code>
                            </span>
                          </li>
                        )}
                        {txDetail.completedAt && (
                          <li style={styles.traceEvent}>
                            <strong>
                              {txDetail.status === 'COMPLETED' ? 'Completed' : 'Recorded outcome'}
                            </strong>
                            <span>{new Date(txDetail.completedAt).toLocaleString()}</span>
                          </li>
                        )}
                      </ol>
                      {!txDetail.completedAt && (
                        <p style={styles.traceEventNote}>
                          No completion timestamp is recorded yet. A recorded state is not proof of
                          settlement.
                        </p>
                      )}
                    </div>
                  )}

                  {(txType === 'DEPOSIT' || txType === 'WITHDRAWAL') &&
                    txDetail.status === 'PENDING' && (
                      <div role="note" style={styles.readOnlyNotice}>
                        This view is read-only. A pending record cannot be completed here and is not
                        evidence of external settlement.
                      </div>
                    )}

                  {(txType === 'DEPOSIT' || txType === 'WITHDRAWAL') && (
                    <div style={styles.nextAction} role="note" aria-label="Next action">
                      <strong>Do not mark success from elapsed time</strong>
                      <p>
                        Provider acceptance, settlement and customer receipt are different facts.
                        Use authorized operational endpoints only when the chosen revision supports
                        them.
                      </p>
                      {onOpenSupport && (
                        <button
                          type="button"
                          style={styles.secondaryBtn}
                          onClick={() =>
                            onOpenSupport({
                              customerId: initialCustomerId,
                              reference: txDetail.paymentReference || txDetail.reference,
                            })
                          }
                        >
                          Support case
                        </button>
                      )}
                    </div>
                  )}

                  {txDetail.status === 'FAILED' && (
                    <div style={styles.failCallout} role="note" aria-label="Failure investigation">
                      <strong>Failure is not a refund instruction</strong>
                      <p>
                        Do not submit a replacement or reverse an unrelated completed transfer.
                        Investigate the recorded failure against the reconciliation record.
                      </p>
                    </div>
                  )}

                  {(onOpenSupport ||
                    onOpenCustomerActivity ||
                    (txDetail.status === 'FAILED' && onBackToReconciliation)) && (
                    <div style={styles.traceActions}>
                      {txDetail.status === 'FAILED' && onBackToReconciliation && (
                        <button
                          type="button"
                          style={styles.secondaryBtn}
                          onClick={onBackToReconciliation}
                        >
                          Back to reconciliation
                        </button>
                      )}
                      {onOpenCustomerActivity && initialCustomerId && (
                        <button
                          type="button"
                          style={styles.secondaryBtn}
                          onClick={() => onOpenCustomerActivity(initialCustomerId)}
                        >
                          Open customer activity
                        </button>
                      )}
                      {txDetail.status === 'FAILED' && onOpenSupport && (
                        <button
                          type="button"
                          style={styles.secondaryBtn}
                          onClick={() =>
                            onOpenSupport({
                              customerId: initialCustomerId,
                              reference: txDetail.paymentReference || txDetail.reference,
                            })
                          }
                        >
                          Open support context
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Fee Simulator: a separate hypothetical tool, not part of transaction lookup. */}
          {canViewGlobalTransactions && (
            <section
              className="mn-transactions__panel mn-transactions__panel--simulator"
              style={styles.feeToolSection}
              aria-label="Fee simulation"
            >
              <details>
                <summary style={styles.sectionTitle}>
                  Pricing Fee Simulator Tool · hypothetical, separate from lookup (closed by
                  default)
                </summary>
                <p style={styles.infoText}>
                  Calculates an NGN virtual-account scenario using the values entered below. These
                  example inputs are not active pricing, a quote, or evidence of a charged fee.
                </p>
                {!canSimulate && (
                  <div role="note" style={styles.readOnlyNotice}>
                    This read-only session cannot run the POST simulation endpoint.
                  </div>
                )}

                {feeValidation && (
                  <ValidationState issues={[{ field: 'Fee simulation', message: feeValidation }]} />
                )}
                {feeError && (
                  <ErrorState
                    description={feeError}
                    onRetry={() =>
                      void handleCalculateFee({ preventDefault: () => {} } as React.FormEvent)
                    }
                    retryLabel="Run simulation again"
                  />
                )}

                <form onSubmit={handleCalculateFee} style={styles.form}>
                  <div style={styles.inputGroup}>
                    <label htmlFor="fee-amount" style={styles.label}>
                      Transaction Amount (NGN)
                    </label>
                    <input
                      id="fee-amount"
                      type="text"
                      inputMode="decimal"
                      style={styles.input}
                      value={amountStr}
                      onChange={(e) => {
                        setAmountStr(e.target.value);
                        setFeeResult(null);
                        setFeeError('');
                        setFeeValidation('');
                      }}
                      disabled={feeLoading}
                    />
                  </div>

                  <div style={styles.grid}>
                    <div style={styles.inputGroup}>
                      <label htmlFor="fee-flat" style={styles.label}>
                        Flat Fee Rule (NGN)
                      </label>
                      <input
                        id="fee-flat"
                        type="text"
                        inputMode="decimal"
                        style={styles.input}
                        value={flatFeeStr}
                        onChange={(e) => {
                          setFlatFeeStr(e.target.value);
                          setFeeResult(null);
                          setFeeError('');
                          setFeeValidation('');
                        }}
                        disabled={feeLoading}
                      />
                    </div>

                    <div style={styles.inputGroup}>
                      <label htmlFor="fee-percent" style={styles.label}>
                        Variable Fee (BPS)
                      </label>
                      <input
                        id="fee-percent"
                        type="number"
                        style={styles.input}
                        value={percentBpsStr}
                        onChange={(e) => {
                          setPercentBpsStr(e.target.value);
                          setFeeResult(null);
                          setFeeError('');
                          setFeeValidation('');
                        }}
                        disabled={feeLoading}
                      />
                    </div>
                  </div>

                  <div style={styles.inputGroup}>
                    <label htmlFor="fee-vat" style={styles.label}>
                      VAT Tax Rate (BPS)
                    </label>
                    <input
                      id="fee-vat"
                      type="number"
                      style={styles.input}
                      value={vatBpsStr}
                      onChange={(e) => {
                        setVatBpsStr(e.target.value);
                        setFeeResult(null);
                        setFeeError('');
                        setFeeValidation('');
                      }}
                      disabled={feeLoading}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={feeLoading || !canSimulate}
                    style={styles.submitBtn}
                  >
                    {feeLoading ? 'Calculating...' : 'Run Simulation'}
                  </button>
                </form>

                {feeResult && (
                  <div style={styles.feeCard}>
                    <h4 style={styles.feeTitle}>Fee Calculation Results</h4>
                    <div style={styles.feeMetaGrid}>
                      <div style={styles.feeRow}>
                        <span style={styles.feeLabel}>Calculated Net Fee:</span>
                        <span style={styles.feeValue}>
                          {formatFinancialAmount(feeResult.feeMinor, 'NGN')}
                        </span>
                      </div>
                      <div style={styles.feeRow}>
                        <span style={styles.feeLabel}>Calculated Tax (VAT):</span>
                        <span style={styles.feeValue}>
                          {formatFinancialAmount(feeResult.vatMinor, 'NGN')}
                        </span>
                      </div>
                      <div style={styles.feeRow}>
                        <span style={styles.feeLabel}>Total Gross Outflow:</span>
                        <span style={styles.feeValue}>
                          {formatFinancialAmount(feeResult.totalMinor, 'NGN')}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </details>
            </section>
          )}
        </div>
      )}
      {selectedHistory && (
        <WorkspaceDrawer
          label="Customer transaction details"
          className="mn-transactions__drawer"
          onDismiss={() => setSelectedHistory(null)}
        >
          <header className="mn-transactions__drawer-header">
            <div>
              <p className="mn-transactions__eyebrow">CUSTOMER TRANSACTION</p>
              <h2>Transaction details</h2>
            </div>
            <button
              type="button"
              className="mn-transactions__detail-button"
              onClick={() => setSelectedHistory(null)}
            >
              Close
            </button>
          </header>
          <div className="mn-transactions__drawer-body">
            <p>Read-only details from the customer transaction history.</p>
            <dl>
              <dt>Transaction ID</dt>
              <dd>{selectedHistory.id}</dd>
              <dt>Type</dt>
              <dd>{selectedHistory.type}</dd>
              <dt>Status</dt>
              <dd>{selectedHistory.status}</dd>
              <dt>Direction</dt>
              <dd>{selectedHistory.direction}</dd>
              <dt>Amount</dt>
              <dd>{formatMinorUnits(selectedHistory.amountMinor, selectedHistory.currency)}</dd>
              <dt>Reference</dt>
              <dd>{selectedHistory.reference || '—'}</dd>
              <dt>Created</dt>
              <dd>{new Date(selectedHistory.createdAt).toLocaleString()}</dd>
            </dl>
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
};

const styles = {
  container: {
    padding: 'clamp(16px, 3vw, 32px)',
    fontFamily: 'var(--mn-font-sans)',
  },
  header: {
    marginBottom: '24px',
  },
  title: {
    fontSize: '22px',
    fontWeight: 'bold',
    color: 'var(--mn-action-primary, #0b624a)',
    margin: '0 0 6px 0',
  },
  subtitle: {
    fontSize: '14px',
    color: 'var(--mn-text-secondary, #52655f)',
    margin: 0,
  },
  backButton: {
    marginTop: '10px',
    padding: '7px 10px',
    border: '1px solid #D1D5DB',
    borderRadius: '6px',
    background: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
  },
  historySection: {
    marginBottom: '24px',
    padding: '20px',
    background: '#FFFFFF',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '8px',
  },
  historyHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap' as const,
    gap: '16px',
    marginBottom: '16px',
  },
  historyCustomer: {
    margin: '-8px 0 0',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: '12px',
    wordBreak: 'break-all' as const,
  },
  historyFilterLabel: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '4px',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: '12px',
  },
  historyFilter: {
    minWidth: '180px',
    height: '36px',
    border: '1px solid #CBD5E1',
    borderRadius: '6px',
    padding: '0 8px',
    background: '#FFFFFF',
  },
  historyTableWrap: {
    overflowX: 'auto' as const,
  },
  historyTable: {
    width: '100%',
    borderCollapse: 'collapse' as const,
    fontSize: '12px',
    textAlign: 'left' as const,
  },
  historyEmpty: {
    padding: '16px',
    color: 'var(--mn-text-secondary, #52655f)',
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: '6px',
    fontSize: '13px',
  },
  historyPager: {
    display: 'flex',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: '8px',
    marginTop: '12px',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: '12px',
  },
  historyPageButton: {
    padding: '6px 10px',
    border: '1px solid #CBD5E1',
    borderRadius: '5px',
    background: '#FFFFFF',
    cursor: 'pointer',
  },
  gapWarning: {
    backgroundColor: 'var(--mn-status-warning-bg, #fff3d9)',
    borderColor: 'var(--mn-status-warning, #8c5600)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderRadius: '6px',
    padding: '16px',
    marginBottom: '24px',
  },
  gapTitle: {
    fontSize: '13px',
    fontWeight: 'bold',
    color: '#78350F',
    display: 'block',
    marginBottom: '6px',
  },
  gapText: {
    fontSize: '12px',
    color: '#78350F',
    margin: 0,
    lineHeight: '18px',
  },
  feeToolSection: {
    marginTop: 24,
  },
  originButtons: {
    display: 'flex',
    gap: 12,
    flexWrap: 'wrap' as const,
    marginTop: 12,
  },
  splitLayout: {
    display: 'flex',
    gap: '24px',
    alignItems: 'flex-start',
    flexWrap: 'wrap' as const,
  },
  leftSection: {
    flex: '1 1 340px',
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '8px',
    padding: '20px',
  },
  sectionTitle: {
    fontSize: '16px',
    fontWeight: 'bold',
    color: 'var(--mn-action-primary, #0b624a)',
    margin: '0 0 16px 0',
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    paddingBottom: '8px',
  },
  searchForm: {
    marginBottom: '20px',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
    gap: '16px',
  },
  inputGroup: {
    display: 'flex',
    flexDirection: 'column' as const,
    marginBottom: '14px',
  },
  label: {
    fontSize: '12px',
    fontWeight: '500',
    color: 'var(--mn-text-secondary, #52655f)',
    marginBottom: '6px',
  },
  select: {
    height: '38px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '6px',
    padding: '0 12px',
    fontSize: '13px',
    backgroundColor: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
  },
  searchRow: {
    display: 'flex',
    gap: '10px',
  },
  input: {
    flex: 1,
    height: '38px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '6px',
    padding: '0 12px',
    fontSize: '13px',
    color: 'var(--mn-text-primary, #132b25)',
  },
  searchBtn: {
    backgroundColor: 'var(--mn-action-primary, #0b624a)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: '6px',
    padding: '0 16px',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  errorBox: {
    backgroundColor: 'var(--mn-status-danger-bg, #fdebe9)',
    color: 'var(--mn-status-danger, #b3261e)',
    fontSize: '13px',
    fontWeight: '500',
    padding: '12px',
    borderRadius: '6px',
    marginBottom: '20px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--mn-status-danger, #b3261e)',
  },
  txEyebrow: {
    margin: '0 0 4px',
    fontSize: '11px',
    fontWeight: 800,
    letterSpacing: '0.08em',
    textTransform: 'uppercase' as const,
    color: '#386b53',
  },
  traceRows: {
    margin: '0 0 12px',
    borderTop: '1px solid #dfe9e1',
  },
  traceRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: '16px',
    padding: '10px 2px',
    borderBottom: '1px solid #e6eee9',
  },
  traceLabel: {
    fontSize: '12px',
    color: 'var(--mn-text-secondary, #52655f)',
  },
  traceValue: {
    margin: 0,
    fontSize: '13px',
    fontWeight: 600,
    color: 'var(--mn-text-primary, #132b25)',
    textAlign: 'right' as const,
    wordBreak: 'break-word' as const,
  },
  techDetails: {
    margin: '4px 0 12px',
    borderTop: '1px solid #dfe9e1',
    borderBottom: '1px solid #dfe9e1',
    padding: '10px 0',
  },
  techSummary: {
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 700,
    color: '#386b53',
  },
  failBanner: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 14px',
    marginBottom: '12px',
    borderRadius: '8px',
    background: '#fdeceb',
    border: '1px solid #e5a39c',
    color: '#7a1d15',
    fontSize: '13px',
  },
  failBannerRef: {
    fontWeight: 600,
    color: '#7a1d15',
  },
  failedPill: {
    background: '#f6d3cf',
    color: '#7a1d15',
    fontWeight: 800,
    fontSize: '11px',
    padding: '3px 10px',
    borderRadius: '999px',
  },
  failedStatus: {
    color: 'var(--mn-status-danger, #b3261e)',
    fontWeight: 'bold',
    backgroundColor: '#fbe6e4',
    padding: '2px 6px',
    borderRadius: '4px',
  },
  failCallout: {
    marginTop: '14px',
    padding: '12px 14px',
    borderRadius: '8px',
    background: '#eef4fb',
    border: '1px solid #b9d2ec',
    color: '#1d3f60',
    fontSize: '12px',
    lineHeight: '18px',
  },
  traceEvents: {
    marginTop: '14px',
    paddingTop: '12px',
    borderTop: '1px solid #dfe9e1',
  },
  traceEventList: {
    listStyle: 'none',
    margin: '8px 0 0',
    padding: '0 0 0 14px',
    borderLeft: '2px solid #cfe2d6',
    display: 'grid',
    gap: '10px',
  },
  traceEvent: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '2px',
    fontSize: '12px',
    color: '#132b25',
  },
  traceEventNote: {
    margin: '10px 0 0 14px',
    fontSize: '11px',
    color: 'var(--mn-text-secondary, #52655f)',
  },
  nextAction: {
    marginTop: '14px',
    padding: '12px 14px',
    borderRadius: '8px',
    background: '#fff6e0',
    border: '1px solid #e6c27a',
    color: '#6f4600',
    fontSize: '12px',
    lineHeight: '18px',
    display: 'grid',
    gap: '8px',
    justifyItems: 'start' as const,
  },
  secondaryBtn: {
    padding: '8px 14px',
    borderRadius: '7px',
    border: '1px solid #78978a',
    background: '#ffffff',
    color: '#006444',
    fontWeight: 700,
    fontSize: '13px',
    cursor: 'pointer',
  },
  traceActions: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    gap: '8px',
    marginTop: '14px',
    paddingTop: '12px',
    borderTop: '1px solid #dfe9e1',
  },
  txCard: {
    backgroundColor: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: '8px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    padding: '16px',
  },
  txTitle: {
    fontSize: '14px',
    fontWeight: 'bold',
    color: 'var(--mn-text-primary, #132b25)',
    margin: '0 0 12px 0',
    borderBottom: '1px dashed #CBD5E1',
    paddingBottom: '6px',
  },
  txMetaGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
    gap: '12px',
    marginBottom: '16px',
  },
  metaItem: {
    fontSize: '11px',
    color: 'var(--mn-text-secondary, #52655f)',
    margin: 0,
    wordBreak: 'break-all' as const,
  },
  successStatus: {
    color: 'var(--mn-status-success, #146348)',
    fontWeight: 'bold',
    backgroundColor: 'var(--mn-status-success-bg, #e4f4ec)',
    padding: '2px 6px',
    borderRadius: '4px',
  },
  pendingStatus: {
    color: 'var(--mn-status-warning, #8c5600)',
    fontWeight: 'bold',
    backgroundColor: 'var(--mn-status-warning-bg, #fff3d9)',
    padding: '2px 6px',
    borderRadius: '4px',
  },
  readOnlyNotice: {
    marginTop: '16px',
    padding: '12px',
    border: '1px solid var(--mn-status-warning, #8c5600)',
    borderRadius: '6px',
    backgroundColor: '#FFFBEB',
    color: '#92400E',
    fontSize: '12px',
    lineHeight: '18px',
  },
  rightSection: {
    flex: '1 1 340px',
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '8px',
    padding: '20px',
  },
  infoText: {
    fontSize: '13px',
    color: 'var(--mn-text-secondary, #52655f)',
    lineHeight: '18px',
    margin: '0 0 16px 0',
  },
  form: {
    display: 'flex',
    flexDirection: 'column' as const,
  },
  submitBtn: {
    backgroundColor: 'var(--mn-action-primary, #0b624a)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: '6px',
    padding: '12px',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    alignSelf: 'flex-start',
    minWidth: '160px',
  },
  feeCard: {
    marginTop: '20px',
    backgroundColor: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: '8px',
    border: '1px solid #CBD5E1',
    padding: '16px',
  },
  feeTitle: {
    fontSize: '14px',
    fontWeight: 'bold',
    color: 'var(--mn-text-primary, #132b25)',
    margin: '0 0 12px 0',
  },
  feeMetaGrid: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '8px',
  },
  feeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '13px',
  },
  feeLabel: {
    color: 'var(--mn-text-secondary, #52655f)',
    fontWeight: '500',
  },
  feeValue: {
    color: 'var(--mn-action-primary, #0b624a)',
    fontWeight: '700',
  },
  journalLinkBox: {
    marginTop: '14px',
    padding: '12px 14px',
    border: '1px solid var(--mn-border-subtle, #cfdad6)',
    borderLeft: '4px solid var(--mn-action-primary, #0b624a)',
    borderRadius: '6px',
    backgroundColor: 'var(--mn-surface-raised, #f5f8f7)',
  },
  journalLinkHead: {
    margin: '0 0 6px 0',
    fontSize: '11px',
    letterSpacing: '0.08em',
    textTransform: 'uppercase' as const,
    color: 'var(--mn-text-secondary, #52655f)',
  },
  journalLinkText: {
    margin: '0 0 8px 0',
    fontSize: '13px',
  },
  journalLinkMeta: {
    display: 'grid',
    gap: '4px',
    fontSize: '13px',
  },
};
