import { PersonName } from '../../components/PersonName';
import { lagosDateTime } from '../../utils/display-time';
import { shortReference } from '../../utils/short-reference';
import { NairaInput } from '../../components/NairaInput';
import { plainWords } from '../../utils/plain-words';
import { RecordNumber } from '../../components/RecordNumber';
import './operational-surfaces.css';
import './reconciliation-workspace.css';
import './platform-funds.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '../../design-system/primitives';
import { WorkspaceFilterTabs } from '../../design-system/WorkspaceDrawer';
import { useAuthStore } from '../../store/auth-store';
import { formatFinancialAmount } from '../../utils/financial-display';
import { SettlementReportReconciliationPanel } from './SettlementReportReconciliationPanel';
import {
  PlatformFundsApi,
  type PlatformFundsBlocker,
  type PlatformFundsBreakdown,
  type PlatformFundsComparisonDetail,
  type PlatformFundsComparisonSummary,
  type PlatformFundsScope,
  type PlatformFundsScopeView,
  type PlatformFundsStatus,
  type PlatformFundsSettlementAccountOption,
  type PlatformFundsSnapshotItem,
} from '../../services/platform-funds-api';

const MINOR_UNITS = /^-?\d{1,19}$/;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Detail-read refusals are shown as the outcome they are, not as a raw transport error.
 *
 * A 404 here is the server's deliberate, uniform refusal for "absent, or outside your institution
 * scope" — it is the same answer a revoked assignment produces, and it must never be softened into
 * a generic failure: staff need to know the comparison was not shown because access was not
 * granted, while knowing nothing about whether the record exists.
 */
const describeDetailFailure = (error: unknown): string => {
  const status = (error as { status?: number } | null)?.status;
  if (status === 404) return 'This check cannot be opened. It may have been removed.';
  if (status === 403) return 'Your role cannot open this check.';
  if (status === 401) return 'You have been signed out. Sign in again.';
  return errorMessage(error);
};

const toLocalInput = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const signedFinancialAmount = (value: string, currency: string): string => {
  if (!MINOR_UNITS.test(value)) return value;
  const formatted = formatFinancialAmount(value.replace(/^\+/, ''), currency);
  return value.startsWith('-') || value === '0' ? formatted : `+${formatted}`;
};

/** The lines of the comparison, in everyday words. */
const LINE_WORDS: Record<string, [string, string]> = {
  CUSTOMER_WALLETS: ['Customer wallets', 'Money that belongs to customers.'],
  AGENT_FLOAT: ['Agent wallets', 'Money that belongs to agents, with commission already paid.'],
  UNPAID_AGENT_COMMISSIONS: ['Commission we still owe', 'Earned by agents but not paid yet.'],
  PLATFORM_EARNINGS_HELD: ['Our own earnings', 'Fees we earned, less commission.'],
  OTHER_HELD: [
    'Other money we hold',
    'VAT, bank transfers still on their way and cash waiting to be collected.',
  ],
  SETTLEMENT_CLEARING: ['Money on its way', 'Sent or received, but not in the bank yet.'],
  SECONDARY_SETTLEMENT_ASSETS: ['Money owed to us', 'It is not in the bank yet.'],
  UNMAPPED: ['Accounts with no place yet', 'A new account we do not know where to put.'],
  INSTITUTION_SUBLEDGER_NET_ZERO: ['Institutions’ own books', ''],
  PLATFORM_BOOKS_NET_ZERO: ['Platform’s own books', ''],
};
/** Why a check cannot be signed off, and what to do about it. */
const BLOCKER_WORDS: Record<string, string> = {
  ACCOUNT_NOT_MAPPED: 'This account is new and has no place in the check. Tell your developer.',
  PLATFORM_ACCOUNT_NOT_CLASSIFIED:
    'This account is new and has no place in the check. Tell your developer.',
  WALLET_OWNER_AMBIGUOUS:
    'We do not know if this wallet belongs to a customer or an agent. Find out and correct it.',
  INSTITUTION_SUBLEDGER_NOT_CONSERVED:
    'An institution’s books do not add up. Run Money checks and find the wrong record.',
  PLATFORM_BOOKS_NOT_CONSERVED:
    'The platform’s books do not add up. Run Money checks and find the wrong record.',
  CONSERVATION_GAP:
    'The lines do not add up to the total. Run Money checks and find the wrong record.',
  LEDGER_NOT_CONSERVED: 'Money in and money out are not the same. Run Money checks first.',
};
const accountWords = (code: string) =>
  plainWords(code.replace(/^PAYMENT-|-NGN$/g, '').replace(/-/g, '_'));

const StatusChip: React.FC<{ status: PlatformFundsStatus }> = ({ status }) => (
  <span className={`mn-platform-funds__chip mn-platform-funds__chip--${status.toLowerCase()}`}>
    {plainWords(status)}
  </span>
);

const ScopeChip: React.FC<{ scope: PlatformFundsScope }> = ({ scope }) => (
  <span className="mn-platform-funds__chip mn-platform-funds__chip--draft">
    {scope === 'PLATFORM' ? 'MonieNaija’s bank' : 'Institution’s bank'}
  </span>
);

const BlockerList: React.FC<{ blockers: PlatformFundsBlocker[] }> = ({ blockers }) => (
  <div className="mn-platform-funds__blockers" role="alert">
    <strong>This cannot be signed off yet.</strong>
    {blockers.map((blocker, index) => (
      <div className="mn-platform-funds__blocker-item" key={`${blocker.code}-${index}`}>
        <div>
          {blocker.accountCode ? <strong>{accountWords(blocker.accountCode)}: </strong> : null}
          {BLOCKER_WORDS[blocker.code] ?? plainWords(blocker.code)}
        </div>
      </div>
    ))}
  </div>
);

const BreakdownTable: React.FC<{ breakdown: PlatformFundsBreakdown }> = ({ breakdown }) => {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const ccy = breakdown.currency;
  const gap = breakdown.reconciliationGapMinor;
  const gapOk = gap === '0';

  // Sub-line grouping inside OTHER_HELD (and any other bucket) for readability.
  const renderAccounts = (
    lineKey: string,
    accounts: PlatformFundsBreakdown['lines'][number]['accounts'],
  ) => {
    const bySubLine = new Map<string, typeof accounts>();
    for (const account of accounts) {
      const group = bySubLine.get(account.subLine) ?? [];
      group.push(account);
      bySubLine.set(account.subLine, group);
    }
    return (
      <div style={{ padding: '4px 8px 12px' }}>
        {[...bySubLine.entries()].map(([subLine, rows]) => (
          <div key={`${lineKey}-${subLine}`}>
            <div className="mn-platform-funds__tile-label" style={{ margin: '8px 0 4px' }}>
              {plainWords(subLine)}
            </div>
            <table className="mn-platform-funds__table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Balance in our records</th>
                  <th className="num">Counted here</th>
                  <th className="num">Payments</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((account) => (
                  <tr key={account.accountId}>
                    <td>{shortReference(account.name)}</td>
                    <td>{formatFinancialAmount(account.balanceMinor, ccy)}</td>
                    <td className="num">{formatFinancialAmount(account.contributionMinor, ccy)}</td>
                    <td className="num">{account.lineCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div>
      <table className="mn-platform-funds__table">
        <thead>
          <tr>
            <th>What it is</th>
            <th className="num">Accounts</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {breakdown.lines.map((line) => (
            <React.Fragment key={line.key}>
              <tr>
                <td>
                  <button
                    type="button"
                    onClick={() => toggle(line.key)}
                    aria-expanded={open.has(line.key)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      font: 'inherit',
                      fontWeight: 600,
                      color: 'var(--mn-accent, #0b6e4f)',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    {open.has(line.key) ? '▾ ' : '▸ '}
                    {LINE_WORDS[line.key]?.[0] ?? line.label}
                  </button>
                  <div style={{ fontSize: 11, opacity: 0.75, marginTop: 2 }}>
                    {LINE_WORDS[line.key]?.[1] ?? line.note}
                  </div>
                </td>
                <td className="num">{line.accounts.length}</td>
                <td className="num">{formatFinancialAmount(line.contributionMinor, ccy)}</td>
              </tr>
              {open.has(line.key) ? (
                <tr>
                  <td colSpan={3}>{renderAccounts(line.key, line.accounts)}</td>
                </tr>
              ) : null}
            </React.Fragment>
          ))}
          <tr>
            <td>
              <strong>
                {LINE_WORDS[breakdown.controlLine.key]?.[0] ?? breakdown.controlLine.label}
              </strong>
              <div style={{ fontSize: 11, opacity: 0.75 }}>
                {breakdown.controlLine.ok
                  ? 'They add up, so nothing is counted here.'
                  : 'They do not add up.'}
              </div>
            </td>
            <td className="num">{breakdown.controlLine.accountCount}</td>
            <td className="num">{formatFinancialAmount(breakdown.controlLine.netMinor, ccy)}</td>
          </tr>
          <tr>
            <td>
              <strong>Total of the lines above</strong>
            </td>
            <td className="num" />
            <td className="num">
              <strong>{formatFinancialAmount(breakdown.breakdownTotalMinor, ccy)}</strong>
            </td>
          </tr>
          <tr>
            <td>
              <strong>What our bank account record says</strong>
            </td>
            <td className="num" />
            <td className="num">
              <strong>
                {formatFinancialAmount(breakdown.settlementAccount.expectedMinor, ccy)}
              </strong>
            </td>
          </tr>
          <tr>
            <td>
              <strong>Difference between the two</strong>
            </td>
            <td className="num" />
            <td className="num" style={{ color: gapOk ? undefined : '#b3261e', fontWeight: 700 }}>
              {formatFinancialAmount(gap, ccy)}
            </td>
          </tr>
        </tbody>
      </table>
      <div style={{ fontSize: 11, marginTop: 10, opacity: 0.85, lineHeight: 1.5 }}>
        <div>
          {breakdown.journalEvidence.journalsConsidered} records counted.
          {breakdown.journalEvidence.maxPostedAt
            ? ` The last one was on ${lagosDateTime(breakdown.journalEvidence.maxPostedAt)}.`
            : ''}{' '}
          {breakdown.journalEvidence.conserved
            ? 'Money in and money out are the same.'
            : 'Money in and money out are not the same. Look into this first.'}
        </div>
      </div>
    </div>
  );
};

const MoneyTile: React.FC<{
  label: string;
  value: string;
  currency: string;
  sub: React.ReactNode;
  alert?: boolean;
  signed?: boolean;
}> = ({ label, value, currency, sub, alert, signed }) => (
  <div className={`mn-platform-funds__tile${alert ? ' mn-platform-funds__tile--alert' : ''}`}>
    <div className="mn-platform-funds__tile-label">{label}</div>
    <div className="mn-platform-funds__tile-value">
      {signed ? signedFinancialAmount(value, currency) : formatFinancialAmount(value, currency)}
    </div>
    <div className="mn-platform-funds__tile-sub">{sub}</div>
  </div>
);

interface CreateFormState {
  settlementAccountId: string;
  ledgerCutoff: string;
  bankCutoff: string;
  statementReference: string;
  bankBalanceMinor: string;
}

const emptyCreateForm = (): CreateFormState => ({
  settlementAccountId: '',
  ledgerCutoff: toLocalInput(new Date()),
  bankCutoff: toLocalInput(new Date()),
  statementReference: '',
  bankBalanceMinor: '',
});

export const PlatformFundsScreen: React.FC<{
  onOpenJournal?: (journalId: string) => void;
  initialWorkspace?: 'cutoff' | 'settlement-reports';
}> = ({ onOpenJournal, initialWorkspace = 'cutoff' }) => {
  const { principal } = useAuthStore();
  const [workspaceTab, setWorkspaceTab] = useState<'cutoff' | 'settlement-reports'>(
    initialWorkspace,
  );
  const roles = useMemo(() => principal?.roles ?? [], [principal]);
  const canRecord = roles.includes('FINANCE_PREPARER');
  const canReviewRole = roles.includes('FINANCE_CONTROLLER');

  const [scopeView, setScopeView] = useState<PlatformFundsScopeView | null>(null);
  const [scopeError, setScopeError] = useState('');
  const [accounts, setAccounts] = useState<PlatformFundsSettlementAccountOption[] | null>(null);
  const [accountsError, setAccountsError] = useState('');

  const [listScope, setListScope] = useState<'' | PlatformFundsScope>('');
  const [listStatus, setListStatus] = useState<'' | PlatformFundsStatus>('');
  const [items, setItems] = useState<PlatformFundsComparisonSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PlatformFundsComparisonDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  /**
   * Compare-and-set guard for the comparison detail read (Arena 11A Group 2.1).
   *
   * Measured defect: comparison A was open, the separate admin revoked cached comparison B's
   * institution assignment, and selecting B returned 404 — yet the screen kept rendering A's
   * payload under B's highlight and never showed the denial. The read that lost the race also
   * overwrote a newer selection. Every detail read now carries the sequence number it was issued
   * under, and a response is applied only when it still owns the newest request AND still matches
   * the selection on screen. Anything else is discarded, so the detail pane can never show one
   * comparison's data under another comparison's label.
   */
  const detailSequence = useRef(0);

  const clearDetail = useCallback(() => {
    detailSequence.current += 1;
    setDetail(null);
    setDetailError('');
    setDetailLoading(false);
  }, []);

  const [mode, setMode] = useState<'detail' | 'create'>('detail');
  const [createForm, setCreateForm] = useState<CreateFormState>(emptyCreateForm);
  const [createError, setCreateError] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [preview, setPreview] = useState<PlatformFundsBreakdown | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');

  const refreshList = useCallback(async () => {
    setListLoading(true);
    setListError('');
    try {
      const response = await PlatformFundsApi.list({
        scope: listScope || undefined,
        status: listStatus || undefined,
        limit: 25,
        offset: 0,
      });
      setItems(Array.isArray(response?.items) ? response.items : []);
      setTotal(typeof response?.total === 'number' ? response.total : 0);
    } catch (error) {
      setListError(errorMessage(error));
    } finally {
      setListLoading(false);
    }
  }, [listScope, listStatus]);

  useEffect(() => {
    let cancelled = false;
    PlatformFundsApi.scope()
      .then((scope) => {
        if (!cancelled)
          setScopeView(
            scope && typeof scope === 'object' && 'mode' in scope
              ? scope
              : { mode: 'NONE', institutionIds: [], platformFunctionGranted: false },
          );
      })
      .catch((error) => {
        if (!cancelled) setScopeError(errorMessage(error));
      });
    PlatformFundsApi.settlementAccounts()
      .then((response) => {
        if (!cancelled) setAccounts(Array.isArray(response?.items) ? response.items : []);
      })
      .catch((error) => {
        if (!cancelled) setAccountsError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const loadDetail = useCallback(async (id: string) => {
    const sequence = detailSequence.current + 1;
    detailSequence.current = sequence;
    setDetailLoading(true);
    setDetailError('');
    // The previous comparison's payload is dropped before the read starts, so a denied,
    // slow or superseded response can never be mistaken for the comparison being selected.
    setDetail(null);
    try {
      const response = await PlatformFundsApi.detail(id);
      if (detailSequence.current !== sequence) return;
      if (!response || response.id !== id) {
        // A response for a different comparison is not an answer to this selection.
        setDetailError(
          'This comparison detail did not match the selected comparison, so it was not displayed. Select it again to retry.',
        );
        return;
      }
      setDetail(response);
    } catch (error) {
      if (detailSequence.current !== sequence) return;
      setDetailError(describeDetailFailure(error));
    } finally {
      if (detailSequence.current === sequence) setDetailLoading(false);
    }
  }, []);

  const select = useCallback(
    (id: string) => {
      if (id === selectedId && detail?.id === id) return;
      setSelectedId(id);
      setMode('detail');
      void loadDetail(id);
    },
    [detail?.id, loadDetail, selectedId],
  );

  const applyDetail = useCallback(
    (next: PlatformFundsComparisonDetail) => {
      // A POST/PATCH response is applied for the comparison the operator is working on; it becomes
      // the newest read so an older in-flight GET cannot overwrite it afterwards.
      detailSequence.current += 1;
      setDetail(next);
      setSelectedId(next.id);
      setDetailError('');
      setDetailLoading(false);
      void refreshList();
    },
    [refreshList],
  );

  const selectedAccount = useMemo(
    () => accounts?.find((account) => account.id === createForm.settlementAccountId) ?? null,
    [accounts, createForm.settlementAccountId],
  );

  const platformAccounts = useMemo(
    () => (accounts ?? []).filter((a) => a.scope !== 'INSTITUTION'),
    [accounts],
  );
  const institutionAccounts = useMemo(
    () => (accounts ?? []).filter((a) => a.scope === 'INSTITUTION'),
    [accounts],
  );

  const bankBalanceValid = MINOR_UNITS.test(createForm.bankBalanceMinor.trim());

  const runPreview = async () => {
    setPreviewBusy(true);
    setPreviewError('');
    setPreview(null);
    try {
      const ledgerCutoff = new Date(createForm.ledgerCutoff);
      if (Number.isNaN(ledgerCutoff.getTime())) throw new Error('That date is not correct');
      const response = await PlatformFundsApi.preview({
        settlementAccountId: createForm.settlementAccountId,
        ledgerCutoff: ledgerCutoff.toISOString(),
      });
      setPreview(response);
    } catch (error) {
      setPreviewError(errorMessage(error));
    } finally {
      setPreviewBusy(false);
    }
  };

  const createComparison = async () => {
    setCreateBusy(true);
    setCreateError('');
    try {
      const ledgerCutoff = new Date(createForm.ledgerCutoff);
      const bankCutoff = new Date(createForm.bankCutoff);
      if (Number.isNaN(ledgerCutoff.getTime())) throw new Error('That date is not correct');
      if (Number.isNaN(bankCutoff.getTime()))
        throw new Error('Statement goes up to is not a valid date');
      const response = await PlatformFundsApi.create({
        settlementAccountId: createForm.settlementAccountId,
        ledgerCutoff: ledgerCutoff.toISOString(),
        bankCutoff: bankCutoff.toISOString(),
        statementReference: createForm.statementReference.trim(),
        bankBalanceMinor: createForm.bankBalanceMinor.trim(),
      });
      applyDetail(response);
      setMode('detail');
      setCreateForm(emptyCreateForm());
      setPreview(null);
    } catch (error) {
      setCreateError(errorMessage(error));
    } finally {
      setCreateBusy(false);
    }
  };

  // ---------------------------------------------------------- detail state
  const [editLedgerCutoff, setEditLedgerCutoff] = useState('');
  const [editBankCutoff, setEditBankCutoff] = useState('');
  const [editStatementReference, setEditStatementReference] = useState('');
  const [editBankBalance, setEditBankBalance] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [timingTitle, setTimingTitle] = useState('');
  const [timingReference, setTimingReference] = useState('');
  const [timingExplanation, setTimingExplanation] = useState('');
  const [timingAmount, setTimingAmount] = useState('');

  const [submitReason, setSubmitReason] = useState('');
  const [reviewReason, setReviewReason] = useState('');
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [snapshots, setSnapshots] = useState<PlatformFundsSnapshotItem[] | null>(null);
  const [snapshotsError, setSnapshotsError] = useState('');
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);

  const detailId = detail?.id ?? null;
  useEffect(() => {
    setActionError('');
    setActionNote('');
    setSubmitReason('');
    setReviewReason('');
    setShowSnapshots(false);
    setSnapshots(null);
    setSnapshotsError('');
    setTimingTitle('');
    setTimingReference('');
    setTimingExplanation('');
    setTimingAmount('');
    if (detail) {
      setEditLedgerCutoff(toLocalInput(new Date(detail.ledgerCutoff)));
      setEditBankCutoff(toLocalInput(new Date(detail.bankCutoff)));
      setEditStatementReference(detail.statementReference);
      setEditBankBalance(detail.bankBalanceMinor);
    }
    // Re-seed only when another comparison is opened, not on every server refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId]);

  const runAction = useCallback(
    async (
      name: string,
      action: () => Promise<PlatformFundsComparisonDetail>,
      successNote: string,
    ) => {
      setBusyAction(name);
      setActionError('');
      setActionNote('');
      try {
        const next = await action();
        applyDetail(next);
        if (name === 'submit') setSubmitReason('');
        if (name === 'approve' || name === 'reject') setReviewReason('');
        if (name === 'add-timing') {
          setTimingTitle('');
          setTimingReference('');
          setTimingExplanation('');
          setTimingAmount('');
        }
        setActionNote(successNote);
      } catch (error) {
        setActionError(errorMessage(error));
      } finally {
        setBusyAction(null);
      }
    },
    [applyDetail],
  );

  const saveEdits = () =>
    detail &&
    runAction(
      'save',
      () => {
        const ledgerCutoff = new Date(editLedgerCutoff);
        const bankCutoff = new Date(editBankCutoff);
        if (Number.isNaN(ledgerCutoff.getTime())) throw new Error('That date is not correct');
        if (Number.isNaN(bankCutoff.getTime()))
          throw new Error('Statement goes up to is not a valid date');
        return PlatformFundsApi.update(detail.id, {
          ledgerCutoff: ledgerCutoff.toISOString(),
          bankCutoff: bankCutoff.toISOString(),
          statementReference: editStatementReference.trim(),
          bankBalanceMinor: editBankBalance.trim(),
        });
      },
      'Comparison updated. Evidence re-generated.',
    );

  const addTiming = () =>
    detail &&
    runAction(
      'add-timing',
      () =>
        PlatformFundsApi.addTimingItem(detail.id, {
          title: timingTitle.trim(),
          reference: timingReference.trim(),
          explanation: timingExplanation.trim(),
          amountMinor: timingAmount.trim(),
        }),
      'Timing item recorded.',
    );

  const removeTiming = (itemId: string) =>
    detail &&
    runAction(
      `remove-timing-${itemId}`,
      () => PlatformFundsApi.removeTimingItem(detail.id, itemId),
      'Timing item removed.',
    );

  const submitForReview = () =>
    detail &&
    runAction(
      'submit',
      () => PlatformFundsApi.submit(detail.id, { reason: submitReason.trim() }),
      'Submitted for independent review.',
    );

  const decide = (decision: 'APPROVE' | 'REJECT') =>
    detail &&
    runAction(
      decision === 'APPROVE' ? 'approve' : 'reject',
      () => PlatformFundsApi.review(detail.id, { decision, reason: reviewReason.trim() }),
      decision === 'APPROVE' ? 'Comparison signed off.' : 'Comparison rejected.',
    );

  const loadSnapshots = async () => {
    if (!detail) return;
    setSnapshotsLoading(true);
    setSnapshotsError('');
    try {
      const response = await PlatformFundsApi.snapshots(detail.id);
      setSnapshots(response.items);
    } catch (error) {
      setSnapshotsError(errorMessage(error));
    } finally {
      setSnapshotsLoading(false);
    }
  };

  const toggleSnapshots = () => {
    const next = !showSnapshots;
    setShowSnapshots(next);
    if (next && snapshots === null) void loadSnapshots();
  };

  // ---------------------------------------------------------------- render
  const listPane = (
    <section className="mn-platform-funds__panel" aria-label="Comparisons">
      <div
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
      >
        <h2 style={{ margin: 0, fontSize: 16 }}>Comparisons</h2>
        {canRecord ? (
          <button
            type="button"
            className="mn-platform-funds__btn"
            onClick={() => {
              setMode('create');
              setCreateError('');
              setPreviewError('');
            }}
          >
            New comparison
          </button>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: 8, margin: '10px 0' }}>
        <select
          className="mn-platform-funds__select"
          value={listScope}
          aria-label="Show for"
          onChange={(event) => setListScope(event.target.value as '' | PlatformFundsScope)}
        >
          <option value="">Everyone</option>
          <option value="PLATFORM">Platform bank</option>
          <option value="INSTITUTION">Institution</option>
        </select>
        <select
          className="mn-platform-funds__select"
          value={listStatus}
          aria-label="Filter by status"
          onChange={(event) => setListStatus(event.target.value as '' | PlatformFundsStatus)}
        >
          <option value="">All statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="SUBMITTED">Submitted</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </div>

      {scopeError ? <div className="mn-platform-funds__error">{scopeError}</div> : null}
      {listError ? <div className="mn-platform-funds__error">{listError}</div> : null}
      {scopeView?.mode === 'NONE' ? (
        <p style={{ fontSize: 13 }}>
          You are not attached to an institution, so you see only the platform’s own checks.
        </p>
      ) : null}
      {listLoading ? <p style={{ fontSize: 13 }}>Loading comparisons…</p> : null}
      {!listLoading && items.length === 0 ? (
        <p style={{ fontSize: 13, opacity: 0.8 }}>
          No comparisons yet. {canRecord ? 'Record one to get started.' : ''}
        </p>
      ) : null}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className="mn-platform-funds__list-item"
          data-selected={selectedId === item.id}
          onClick={() => select(item.id)}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 8,
              alignItems: 'center',
            }}
          >
            <strong>
              <strong>{item.settlementAccountName ?? accountWords(item.settlementAccountCode)}</strong>
            </strong>
            <StatusChip status={item.status} />
          </div>
          <div style={{ fontSize: 12, marginTop: 4 }}>{item.statementReference}</div>
          <div
            style={{
              fontSize: 11,
              marginTop: 4,
              display: 'flex',
              justifyContent: 'space-between',
              gap: 8,
              opacity: 0.85,
            }}
          >
            <span>
              Difference{' '}
              <strong>{signedFinancialAmount(item.differenceMinor, item.currency)}</strong>
            </span>
            <span>{lagosDateTime(item.createdAt)}</span>
          </div>
        </button>
      ))}
      <div style={{ fontSize: 11, opacity: 0.7, marginTop: 8 }}>{total} total</div>
    </section>
  );

  const bankBalancePreview = MINOR_UNITS.test(createForm.bankBalanceMinor.trim())
    ? formatFinancialAmount(createForm.bankBalanceMinor.trim(), selectedAccount?.currency ?? 'NGN')
    : null;

  const createPane = (
    <section className="mn-platform-funds__panel" aria-label="New comparison">
      <h2 style={{ marginTop: 0, fontSize: 16 }}>New comparison</h2>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        Choose the bank account and type the balance your bank shows. We work out what it should be
        from our records and show the difference.
      </p>

      {accountsError ? <div className="mn-platform-funds__error">{accountsError}</div> : null}
      {createError ? <div className="mn-platform-funds__error">{createError}</div> : null}

      <div className="mn-platform-funds__form-row">
        <label htmlFor="pf-account">Bank account</label>
        <select
          id="pf-account"
          className="mn-platform-funds__select"
          value={createForm.settlementAccountId}
          onChange={(event) => {
            setCreateForm((form) => ({ ...form, settlementAccountId: event.target.value }));
            setPreview(null);
          }}
        >
          <option value="">Select an account…</option>
          {platformAccounts.length > 0 ? (
            <optgroup label="Platform bank accounts">
              {platformAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {plainWords(account.code)} — {account.name} ({account.currency})
                </option>
              ))}
            </optgroup>
          ) : null}
          {institutionAccounts.length > 0 ? (
            <optgroup label="Institution settlement accounts">
              {institutionAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {plainWords(account.code)} — {account.name}
                  {account.institutionCode ? ` (${account.institutionCode})` : ''} (
                  {account.currency})
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
        {selectedAccount ? (
          <small>
            Currency: <strong>{selectedAccount.currency}</strong> · customer money ·{' '}
            {selectedAccount.scope === 'INSTITUTION'
              ? `institution ${selectedAccount.institutionCode ?? selectedAccount.institutionId}`
              : 'platform bank'}
          </small>
        ) : null}
      </div>

      <div className="mn-platform-funds__form-row">
        <label htmlFor="pf-ledger-cutoff">Up to this date and time</label>
        <input
          id="pf-ledger-cutoff"
          type="datetime-local"
          className="mn-platform-funds__input"
          value={createForm.ledgerCutoff}
          onChange={(event) => {
            setCreateForm((form) => ({ ...form, ledgerCutoff: event.target.value }));
            setPreview(null);
          }}
        />
        <small>Only payments up to this date and time are counted.</small>
      </div>

      <div className="mn-platform-funds__form-row">
        <label htmlFor="pf-bank-cutoff">Statement goes up to</label>
        <input
          id="pf-bank-cutoff"
          type="datetime-local"
          className="mn-platform-funds__input"
          value={createForm.bankCutoff}
          onChange={(event) =>
            setCreateForm((form) => ({ ...form, bankCutoff: event.target.value }))
          }
        />
        <small>The last date and time on the bank statement.</small>
      </div>

      <div className="mn-platform-funds__form-row">
        <label htmlFor="pf-statement-ref">Statement reference</label>
        <input
          id="pf-statement-ref"
          className="mn-platform-funds__input"
          placeholder="e.g. ZENITH-STMT-2026-11-24-0842"
          value={createForm.statementReference}
          onChange={(event) =>
            setCreateForm((form) => ({ ...form, statementReference: event.target.value }))
          }
        />
      </div>

      <div className="mn-platform-funds__form-row">
        <label htmlFor="pf-bank-balance">Bank balance (₦)</label>
        <NairaInput
          id="pf-bank-balance"
          className="mn-platform-funds__input"
          placeholder="For example 2,450,000"
          allowNegative
          minor={createForm.bankBalanceMinor}
          onMinor={(bankBalanceMinor) => setCreateForm((form) => ({ ...form, bankBalanceMinor }))}
        />
        <small>{bankBalanceValid ? bankBalancePreview : 'Type the amount in naira.'}</small>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="mn-platform-funds__btn mn-platform-funds__btn--secondary"
          disabled={!createForm.settlementAccountId || previewBusy}
          onClick={() => void runPreview()}
        >
          {previewBusy ? 'Working it out…' : 'Show what our records say'}
        </button>
        <button
          type="button"
          className="mn-platform-funds__btn"
          disabled={
            !createForm.settlementAccountId ||
            !bankBalanceValid ||
            createForm.statementReference.trim().length < 3 ||
            createBusy
          }
          onClick={() => void createComparison()}
        >
          {createBusy ? 'Creating…' : 'Create comparison'}
        </button>
        <button
          type="button"
          className="mn-platform-funds__btn mn-platform-funds__btn--secondary"
          onClick={() => setMode('detail')}
        >
          Cancel
        </button>
      </div>

      {previewError ? <div className="mn-platform-funds__error">{previewError}</div> : null}
      {preview ? (
        <div style={{ marginTop: 12 }}>
          <div className="mn-platform-funds__tile-label">Preview — nothing has been saved</div>
          <div className="mn-platform-funds__tiles" style={{ marginTop: 8 }}>
            <MoneyTile
              label="Should be"
              value={preview.settlementAccount.expectedMinor}
              currency={preview.currency}
              sub={`As of ${lagosDateTime(preview.ledgerCutoff)} · ${preview.accountingUnit}`}
            />
            <MoneyTile
              label="Breakdown total"
              value={preview.breakdownTotalMinor}
              currency={preview.currency}
              sub="Σ every bucket (conservation-must-hold)"
            />
            <MoneyTile
              label="Gap"
              value={preview.reconciliationGapMinor}
              currency={preview.currency}
              signed
              alert={preview.reconciliationGapMinor !== '0'}
              sub="Must be exactly zero to complete the mapping"
            />
          </div>
          {preview.mappingComplete ? (
            <div className="mn-platform-funds__success">
              Mapping complete — sign-off is possible.
            </div>
          ) : (
            <BlockerList blockers={preview.blockers} />
          )}
        </div>
      ) : null}
    </section>
  );

  const isDraft = detail?.status === 'DRAFT';
  const editBankBalanceValid = detail ? MINOR_UNITS.test(editBankBalance.trim()) : false;

  const detailPane = detail ? (
    <section
      className="mn-platform-funds__panel"
      aria-label="Comparison detail"
      data-comparison-id={detail.id}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 12,
          alignItems: 'flex-start',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>{detail.settlementAccountName}</h2>
          <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>
            Statement <strong>{detail.statementReference}</strong> · recorded by{' '}
            <PersonName id={detail.createdBy} /> · {lagosDateTime(detail.createdAt)}
          </div>
          <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <StatusChip status={detail.status} />
            <ScopeChip scope={detail.scope} />
            {detail.mappingComplete ? (
              <span className="mn-platform-funds__chip mn-platform-funds__chip--approved">
                Ready to sign off
              </span>
            ) : (
              <span className="mn-platform-funds__chip mn-platform-funds__chip--rejected">
                Cannot be signed off yet
              </span>
            )}
          </div>
        </div>
      </div>

      {actionError ? <div className="mn-platform-funds__error">{actionError}</div> : null}
      {actionNote ? <div className="mn-platform-funds__success">{actionNote}</div> : null}

      <div className="mn-platform-funds__tiles">
        <MoneyTile
          label="Should be"
          value={detail.expectedMinor}
          currency={detail.currency}
          sub={<>From our records, up to {lagosDateTime(detail.ledgerCutoff)}</>}
        />
        <MoneyTile
          label="In the bank"
          value={detail.bankBalanceMinor}
          currency={detail.currency}
          sub={<>Typed by staff, up to {lagosDateTime(detail.bankCutoff)}</>}
        />
        <MoneyTile
          label="Difference"
          value={detail.differenceMinor}
          currency={detail.currency}
          signed
          sub="A plus means the bank has more than our records."
        />
        <MoneyTile
          label="Unexplained difference"
          value={detail.unexplainedMinor}
          currency={detail.currency}
          signed
          alert={detail.unexplainedMinor !== '0'}
          sub={
            detail.timingTotalMinor === '0'
              ? 'Nothing explained yet.'
              : `After explaining ${formatFinancialAmount(detail.timingTotalMinor, detail.currency)}.`
          }
        />
      </div>

      {!detail.breakdown.mappingComplete ? <BlockerList blockers={detail.blockers} /> : null}

      <h3 style={{ fontSize: 14, marginBottom: 4 }}>What makes up our figure</h3>
      <BreakdownTable breakdown={detail.breakdown} />

      <h3 style={{ fontSize: 14, margin: '16px 0 4px' }}>Explain the difference</h3>
      <p style={{ fontSize: 12, marginTop: 0, opacity: 0.85 }}>
        Use a plus amount when the bank has MORE than our records (money on its way in). Use a minus
        amount when it has LESS (charges we have not recorded). Whatever is left unexplained stays
        on show.
      </p>
      {detail.timingItems.length === 0 ? (
        <p style={{ fontSize: 13, opacity: 0.8 }}>Nothing explained yet.</p>
      ) : (
        <table className="mn-platform-funds__table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Reference</th>
              <th className="num">Amount</th>
              <th>Explanation</th>
              {isDraft ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {detail.timingItems.map((item) => (
              <tr key={item.id}>
                <td>{item.title}</td>
                <td>
                  <code>{item.reference}</code>
                </td>
                <td className="num">{signedFinancialAmount(item.amountMinor, detail.currency)}</td>
                <td style={{ maxWidth: 320 }}>{item.explanation}</td>
                {isDraft ? (
                  <td className="num">
                    <button
                      type="button"
                      className="mn-platform-funds__btn mn-platform-funds__btn--secondary"
                      style={{ padding: '4px 8px', fontSize: 11 }}
                      disabled={busyAction === `remove-timing-${item.id}`}
                      onClick={() => void removeTiming(item.id)}
                    >
                      Remove
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {isDraft ? (
        <div style={{ marginTop: 10 }}>
          <div className="mn-platform-funds__tile-label" style={{ marginBottom: 6 }}>
            Add an explanation
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 8,
            }}
          >
            <input
              className="mn-platform-funds__input"
              placeholder="What it is (for example, money on its way)"
              value={timingTitle}
              aria-label="What it is"
              onChange={(event) => setTimingTitle(event.target.value)}
            />
            <input
              className="mn-platform-funds__input"
              placeholder="Reference on the statement"
              value={timingReference}
              aria-label="Reference on the statement"
              onChange={(event) => setTimingReference(event.target.value)}
            />
            <NairaInput
              className="mn-platform-funds__input"
              placeholder="Amount (₦, plus or minus)"
              aria-label="Amount in naira"
              allowNegative
              minor={timingAmount}
              onMinor={setTimingAmount}
            />
          </div>
          <textarea
            className="mn-platform-funds__textarea"
            style={{ width: '100%', marginTop: 8, minHeight: 44 }}
            placeholder="Why this explains part of the difference (required)"
            value={timingExplanation}
            aria-label="Why it explains the difference"
            onChange={(event) => setTimingExplanation(event.target.value)}
          />
          <button
            type="button"
            className="mn-platform-funds__btn mn-platform-funds__btn--secondary"
            style={{ marginTop: 6 }}
            disabled={
              busyAction === 'add-timing' ||
              timingTitle.trim().length < 3 ||
              timingReference.trim().length < 3 ||
              timingExplanation.trim().length < 3 ||
              !MINOR_UNITS.test(timingAmount.trim())
            }
            onClick={() => void addTiming()}
          >
            {busyAction === 'add-timing' ? 'Saving…' : 'Add'}
          </button>
        </div>
      ) : null}

      <h3 style={{ fontSize: 14, margin: '16px 0 4px' }}>The bank statement</h3>
      {isDraft ? (
        <div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: 8,
            }}
          >
            <div className="mn-platform-funds__form-row" style={{ marginBottom: 0 }}>
              <label htmlFor="pf-edit-ledger">Up to this date and time</label>
              <input
                id="pf-edit-ledger"
                type="datetime-local"
                className="mn-platform-funds__input"
                value={editLedgerCutoff}
                onChange={(event) => setEditLedgerCutoff(event.target.value)}
              />
            </div>
            <div className="mn-platform-funds__form-row" style={{ marginBottom: 0 }}>
              <label htmlFor="pf-edit-bank">Statement goes up to</label>
              <input
                id="pf-edit-bank"
                type="datetime-local"
                className="mn-platform-funds__input"
                value={editBankCutoff}
                onChange={(event) => setEditBankCutoff(event.target.value)}
              />
            </div>
            <div className="mn-platform-funds__form-row" style={{ marginBottom: 0 }}>
              <label htmlFor="pf-edit-ref">Statement reference</label>
              <input
                id="pf-edit-ref"
                className="mn-platform-funds__input"
                value={editStatementReference}
                onChange={(event) => setEditStatementReference(event.target.value)}
              />
            </div>
            <div className="mn-platform-funds__form-row" style={{ marginBottom: 0 }}>
              <label htmlFor="pf-edit-balance">Bank balance (₦)</label>
              <NairaInput
                id="pf-edit-balance"
                className="mn-platform-funds__input"
                allowNegative
                minor={editBankBalance}
                onMinor={setEditBankBalance}
              />
            </div>
          </div>
          <button
            type="button"
            className="mn-platform-funds__btn mn-platform-funds__btn--secondary"
            style={{ marginTop: 8 }}
            disabled={
              busyAction === 'save' ||
              !editBankBalanceValid ||
              editStatementReference.trim().length < 3
            }
            onClick={() => void saveEdits()}
          >
            {busyAction === 'save' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      ) : (
        <dl
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 12,
            fontSize: 13,
          }}
        >
          <div>
            <dt className="mn-platform-funds__tile-label">Statement reference</dt>
            <dd style={{ margin: 0 }}>{detail.statementReference}</dd>
          </div>
          <div>
            <dt className="mn-platform-funds__tile-label">Statement goes up to</dt>
            <dd style={{ margin: 0 }}>{lagosDateTime(detail.bankCutoff)}</dd>
          </div>
          <div>
            <dt className="mn-platform-funds__tile-label">Up to</dt>
            <dd style={{ margin: 0 }}>{lagosDateTime(detail.ledgerCutoff)}</dd>
          </div>
          <div>
            <dt className="mn-platform-funds__tile-label">Bank balance</dt>
            <dd style={{ margin: 0 }}>
              {formatFinancialAmount(detail.bankBalanceMinor, detail.currency)}
            </dd>
          </div>
        </dl>
      )}

      <h3 style={{ fontSize: 14, margin: '16px 0 4px' }}>Send and approve</h3>
      {detail.status === 'DRAFT' ? (
        <div>
          <p style={{ fontSize: 12, marginTop: 0 }}>
            A finance controller has to approve it. You cannot approve your own. Nothing here moves
            money.
          </p>

          <div className="mn-platform-funds__form-row">
            <label htmlFor="pf-submit-reason">Note for the approver</label>
            <input
              id="pf-submit-reason"
              className="mn-platform-funds__input"
              placeholder="For example, checked against the bank statement"
              value={submitReason}
              onChange={(event) => setSubmitReason(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="mn-platform-funds__btn"
            disabled={
              !detail.canSubmit || busyAction === 'submit' || submitReason.trim().length < 3
            }
            onClick={() => void submitForReview()}
          >
            {busyAction === 'submit' ? 'Sending…' : 'Send for approval'}
          </button>
        </div>
      ) : null}

      {detail.status === 'SUBMITTED' ? (
        <div>
          <p style={{ fontSize: 12, marginTop: 0 }}>
            Submitted by <PersonName id={detail.submittedBy} /> ·{' '}
            {detail.submittedAt ? lagosDateTime(detail.submittedAt) : ''}
            {detail.approval ? (
              <>
                {' '}
                · approval <code>{plainWords(detail.approval.status)}</code> (expires{' '}
                {lagosDateTime(detail.approval.expiresAt)})
              </>
            ) : null}
          </p>
          {detail.selfApprovalDenied ? (
            <div className="mn-platform-funds__error" role="alert">
              You sent this, so a finance controller has to approve it.
            </div>
          ) : canReviewRole ? (
            <div>
              <div className="mn-platform-funds__form-row">
                <label htmlFor="pf-review-reason">Your comment</label>
                <textarea
                  id="pf-review-reason"
                  className="mn-platform-funds__textarea"
                  style={{ minHeight: 60 }}
                  placeholder="What you checked"
                  value={reviewReason}
                  onChange={(event) => setReviewReason(event.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="mn-platform-funds__btn"
                  disabled={
                    !detail.canReview || busyAction === 'approve' || reviewReason.trim().length < 3
                  }
                  onClick={() => void decide('APPROVE')}
                >
                  {busyAction === 'approve' ? 'Saving…' : 'Approve'}
                </button>
                <button
                  type="button"
                  className="mn-platform-funds__btn mn-platform-funds__btn--danger"
                  disabled={
                    !detail.canReview || busyAction === 'reject' || reviewReason.trim().length < 3
                  }
                  onClick={() => void decide('REJECT')}
                >
                  {busyAction === 'reject' ? 'Saving…' : 'Refuse'}
                </button>
              </div>
            </div>
          ) : (
            <p style={{ fontSize: 13 }}>
              Waiting for a finance controller. Your role cannot approve it.
            </p>
          )}
        </div>
      ) : null}

      {detail.status === 'APPROVED' || detail.status === 'REJECTED' ? (
        <div
          className={`mn-platform-funds__decision mn-platform-funds__decision--${detail.status.toLowerCase()}`}
          role="status"
        >
          <strong>{detail.status === 'APPROVED' ? 'Signed off' : 'Refused'}</strong> by{' '}
          <PersonName id={detail.reviewedBy} /> ·{' '}
          {detail.reviewedAt ? lagosDateTime(detail.reviewedAt) : ''}
          {detail.decisionReason ? (
            <div style={{ marginTop: 6 }}>Comment: {detail.decisionReason}</div>
          ) : null}
          <div style={{ fontSize: 11, opacity: 0.8, marginTop: 6 }}>
            This has been decided and cannot be changed.
          </div>
        </div>
      ) : null}

      <div style={{ marginTop: 16 }}>
        <button
          type="button"
          className="mn-platform-funds__btn mn-platform-funds__btn--secondary"
          onClick={toggleSnapshots}
          aria-expanded={showSnapshots}
        >
          {showSnapshots ? 'Hide' : 'Show'} saved copies ({detail.snapshotCount})
        </button>
        {showSnapshots ? (
          <div style={{ marginTop: 8 }}>
            {snapshotsLoading ? <p style={{ fontSize: 13 }}>Loading…</p> : null}
            {snapshotsError ? (
              <div className="mn-platform-funds__error">{snapshotsError}</div>
            ) : null}
            {snapshots ? (
              <table className="mn-platform-funds__table">
                <thead>
                  <tr>
                    <th>Version</th>
                    <th>Reason</th>
                    <th>Created</th>
                    <th>Check code</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshots.map((snapshot) => (
                    <tr key={snapshot.id}>
                      <td>{snapshot.version}</td>
                      <td>{plainWords(snapshot.reason)}</td>
                      <td>{lagosDateTime(snapshot.createdAt)}</td>
                      <td>
                        <span className="mn-platform-funds__mono">
                          {snapshot.evidenceHash.slice(0, 8).toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  ) : (
    <section className="mn-platform-funds__panel" aria-label="Comparison detail">
      {detailLoading ? (
        <p style={{ fontSize: 13 }}>Loading comparison…</p>
      ) : (
        <div>
          {detailError ? (
            <div
              className="mn-platform-funds__error"
              role="alert"
              data-testid="platform-funds-detail-denial"
            >
              <strong>Comparison not shown.</strong> {detailError}
            </div>
          ) : null}
          {!detailError ? (
            <p style={{ fontSize: 13, opacity: 0.85 }}>
              Choose a comparison on the left, or start a new one. This never moves money.
            </p>
          ) : null}
        </div>
      )}
    </section>
  );

  return (
    <div className="mn-reconciliation__workspace mn-platform-funds">
      <PageHeader
        breadcrumb={['Finance', 'Bank balance check']}
        title="Bank balance check"
        description="Compare the money our books say we hold with the money that is really in the bank."
      />
      <WorkspaceFilterTabs
        label="Bank balance check"
        value={workspaceTab}
        options={[
          { value: 'cutoff', label: 'Compare balances' },
          { value: 'settlement-reports', label: 'Bank and provider reports' },
        ]}
        onChange={(value) => setWorkspaceTab(value as 'cutoff' | 'settlement-reports')}
      />
      {workspaceTab === 'settlement-reports' ? (
        <SettlementReportReconciliationPanel onOpenJournal={onOpenJournal} />
      ) : (
        <>
          <div className="mn-platform-funds__notice">
            One person enters the bank balance and a second person approves the comparison.
            <p role="note" aria-label="Missing is not zero" style={{ margin: '6px 0 0' }}>
              <strong>No bank connected yet.</strong> Type the balance from the bank statement until
              a bank is connected.
            </p>
          </div>
          <div className="mn-platform-funds__layout">
            {listPane}
            {mode === 'create' ? createPane : detailPane}
          </div>
        </>
      )}
    </div>
  );
};
