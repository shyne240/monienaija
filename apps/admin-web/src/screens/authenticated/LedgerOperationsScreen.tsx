import './operational-surfaces.css';
import { PageHeader, ScrollRegion } from '../../design-system/primitives';
import './commercial-config.css';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import React, { useState, useEffect, useRef } from 'react';
import './ledger-workspace.css';
import { formatFinancialAmount } from '../../utils/financial-display';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import {
  FinanceOperationsApi,
  type JournalSearchResponse,
  type JournalSourceLink,
  type LedgerJournalDetail,
  type LedgerJournalSummary,
  type ReversalEligibility,
} from '../../services/finance-operations-api';
import { resolveTransactionHistoryLink, transactionHistoryLink } from './transaction-history-link';
import { walletToBankStatusCopy } from './wallet-to-bank-presentation';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ValidationState,
} from '../../design-system/workflow-states';
import { plainWords } from '../../utils/plain-words';
import { lagosDate, lagosDateTime } from '../../utils/display-time';
import { shortReference } from '../../utils/short-reference';

interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  accountType: string;
  normalBalance: string;
  currency: string;
  accountingUnit: string;
  status: string;
  balanceMinor?: string;
}

interface JournalLine {
  id: string;
  accountId: string;
  direction: 'DEBIT' | 'CREDIT';
  amountMinor: string;
}

interface Journal {
  id: string;
  status: string;
  currency: string;
  accountingUnit: string;
  reference?: string;
  description?: string;
  createdAt: string;
  reversalOfJournalId?: string | null;
  idempotencyKey?: string;
  lines: JournalLine[];
}

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value === value.trim();
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);
const isDateText = (value: unknown): value is string =>
  isText(value) && Number.isFinite(Date.parse(value));
const isCurrency = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const isMinor = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+$/.test(value);
const isPositiveMinor = (value: unknown): value is string => isMinor(value) && BigInt(value) > 0n;

/** Reversal kind and its journal links must agree; a kind alone is not a recorded fact. */
function validReversalState(value: unknown, journalId: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind === 'NORMAL')
    return value.reversalOfJournalId === null && value.reversedByJournalId === null;
  if (value.kind === 'IS_REVERSAL')
    return (
      isText(value.reversalOfJournalId) &&
      value.reversalOfJournalId !== journalId &&
      value.reversedByJournalId === null
    );
  if (value.kind === 'REVERSED')
    return (
      value.reversalOfJournalId === null &&
      isText(value.reversedByJournalId) &&
      value.reversedByJournalId !== journalId
    );
  return false;
}

/** Trial-balance account rows: every carried field verifies before a balance is shown as fact.
 * accountingUnit/status stay optional because older account projections omit them. */
export function validLedgerAccountList(
  value: unknown,
  searchCurrency: string,
): value is LedgerAccount[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const account of value) {
    if (!isRecord(account) || !isText(account.id) || ids.has(account.id)) return false;
    ids.add(account.id);
    if (
      !isText(account.code) ||
      !isText(account.name) ||
      !isText(account.accountType) ||
      (account.normalBalance !== 'DEBIT' && account.normalBalance !== 'CREDIT') ||
      !isCurrency(account.currency) ||
      (searchCurrency !== '' && account.currency !== searchCurrency) ||
      (account.status !== undefined && !isText(account.status)) ||
      (account.accountingUnit !== undefined && !isText(account.accountingUnit)) ||
      (account.balanceMinor !== undefined &&
        (typeof account.balanceMinor !== 'string' ||
          !/^-?\d+$/.test(account.balanceMinor) ||
          account.balanceMinor === '-0'))
    )
      return false;
  }
  return true;
}

function validInstitution(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) &&
      isText(value.id) &&
      isText(value.code) &&
      isText(value.name) &&
      isText(value.status))
  );
}

function validSourceLink(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) &&
      isText(value.type) &&
      isText(value.id) &&
      isTextOrNull(value.reference) &&
      isText(value.status) &&
      [
        'JOURNAL_ID',
        'CLAIM_JOURNAL_ID',
        'DURABLE_INBOUND_LINK',
        'LEGACY_RECEIPT_JOURNAL',
        'DIRECT_CREDIT_JOURNAL',
      ].includes(value.linkedBy) &&
      typeof value.navigable === 'boolean')
  );
}

/** Double-entry lines: unique ids, positive minor amounts, debits equal credits. */
function validBalancedLines(lines: unknown, detailed: boolean): boolean {
  if (!Array.isArray(lines) || lines.length < 2) return false;
  const ids = new Set<string>();
  const numbers = new Set<number>();
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    if (!isRecord(line) || !isText(line.id) || ids.has(line.id)) return false;
    ids.add(line.id);
    if (!isText(line.accountId)) return false;
    if (line.direction !== 'DEBIT' && line.direction !== 'CREDIT') return false;
    if (!isPositiveMinor(line.amountMinor)) return false;
    if (line.direction === 'DEBIT') debit += BigInt(line.amountMinor);
    else credit += BigInt(line.amountMinor);
    if (detailed) {
      if (!Number.isSafeInteger(line.lineNumber) || line.lineNumber < 1) return false;
      if (numbers.has(line.lineNumber)) return false;
      numbers.add(line.lineNumber);
      if (
        !isText(line.accountCode) ||
        !isText(line.accountName) ||
        !isText(line.accountType) ||
        !isText(line.institutionalScope) ||
        !isTextOrNull(line.institutionId) ||
        !isCurrency(line.currency) ||
        !isText(line.accountingUnit)
      )
        return false;
    }
  }
  return debit > 0n && debit === credit;
}

export const validJournal = (value: any, id: string): value is Journal =>
  isRecord(value) &&
  isText(id) &&
  value.id === id &&
  isText(value.status) &&
  isCurrency(value.currency) &&
  isText(value.accountingUnit) &&
  (value.reference === undefined || isTextOrNull(value.reference)) &&
  (value.description === undefined || isTextOrNull(value.description)) &&
  (value.createdAt === undefined || isDateText(value.createdAt)) &&
  (value.reversalOfJournalId === undefined || isTextOrNull(value.reversalOfJournalId)) &&
  (value.reversalOfJournalId === undefined ||
    value.reversalOfJournalId === null ||
    value.reversalOfJournalId !== id) &&
  (value.idempotencyKey === undefined || isText(value.idempotencyKey)) &&
  validBalancedLines(value.lines, false);

/**
 * Finance-operations payloads are validated before they reach the render tree. A screen that
 * assumed the shape would throw on a partial response and take the whole ledger desk down with it;
 * an unreadable payload is reported instead, and the governed reversal workflow above is untouched.
 */
export function validJournalDetail(value: any): value is LedgerJournalDetail {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isTextOrNull(value.reference) &&
    isTextOrNull(value.description) &&
    isText(value.status) &&
    isCurrency(value.currency) &&
    isText(value.accountingUnit) &&
    isMinor(value.totalMinor) &&
    Number.isSafeInteger(value.lineCount) &&
    Array.isArray(value.lines) &&
    value.lineCount === value.lines.length &&
    validInstitution(value.institution) &&
    validSourceLink(value.source) &&
    validReversalState(value.reversal, value.id) &&
    isDateText(value.createdAt) &&
    isDateText(value.postedAt) &&
    Date.parse(value.postedAt) >= Date.parse(value.createdAt) &&
    isText(value.idempotencyKey) &&
    isTextOrNull(value.correlationId) &&
    isRecord(value.metadata) &&
    validBalancedLines(value.lines, true)
  );
}

export function validEligibility(value: any): value is ReversalEligibility {
  if (!isRecord(value)) return false;
  if (
    !isText(value.journalId) ||
    typeof value.eligible !== 'boolean' ||
    !['REQUEST_REVERSAL', 'AWAIT_APPROVAL', 'EXECUTE_REVERSAL', 'NONE'].includes(
      value.nextAction,
    ) ||
    !isText(value.nextActionLabel) ||
    !isText(value.reasonCode) ||
    !isText(value.reason)
  )
    return false;
  if (
    !isRecord(value.permissions) ||
    typeof value.permissions.canView !== 'boolean' ||
    typeof value.permissions.canRequest !== 'boolean' ||
    typeof value.permissions.canExecute !== 'boolean'
  )
    return false;
  // A named write step must carry the matching server permission; the UI never
  // offers a reversal step the eligibility read itself does not permit.
  if (value.nextAction === 'REQUEST_REVERSAL' && !value.permissions.canRequest) return false;
  if (value.nextAction === 'EXECUTE_REVERSAL' && !value.permissions.canExecute) return false;
  if (
    value.approval !== null &&
    !(
      isRecord(value.approval) &&
      isText(value.approval.approvalId) &&
      isText(value.approval.status) &&
      isDateText(value.approval.requestedAt) &&
      isDateText(value.approval.expiresAt) &&
      Date.parse(value.approval.expiresAt) > Date.parse(value.approval.requestedAt) &&
      isText(value.approval.requestedBy) &&
      isTextOrNull(value.approval.approvedBy) &&
      isText(value.approval.actionType) &&
      isText(value.approval.resourceType) &&
      isText(value.approval.reason)
    )
  )
    return false;
  if (
    !Array.isArray(value.blockers) ||
    !value.blockers.every(
      (blocker: any) =>
        isRecord(blocker) &&
        isText(blocker.code) &&
        isText(blocker.message) &&
        isText(blocker.action),
    )
  )
    return false;
  return (
    isRecord(value.governance) &&
    isText(value.governance.actionType) &&
    isText(value.governance.resourceType) &&
    isText(value.governance.makerRole) &&
    isText(value.governance.checkerRole) &&
    isText(value.governance.note)
  );
}

export function validJournalSearch(value: any): value is JournalSearchResponse {
  if (!isRecord(value) || !Array.isArray(value.items)) return false;
  if (!Number.isSafeInteger(value.total) || value.total < 0) return false;
  if (!Number.isSafeInteger(value.limit) || value.limit < 1) return false;
  if (!Number.isSafeInteger(value.offset) || value.offset < 0) return false;
  if (value.items.length > value.limit) return false;
  if (value.offset + value.items.length > value.total) return false;
  if (typeof value.hasMore !== 'boolean') return false;
  if (value.hasMore !== value.offset + value.items.length < value.total) return false;
  if (!isRecord(value.range) || !isDateText(value.range.from) || !isDateText(value.range.to))
    return false;
  if (Date.parse(value.range.to) < Date.parse(value.range.from)) return false;
  if (!isRecord(value.scope)) return false;
  if (!['PLATFORM', 'INSTITUTIONS', 'NONE'].includes(value.scope.mode)) return false;
  if (!Array.isArray(value.scope.institutionIds)) return false;
  if (!value.scope.institutionIds.every(isText)) return false;
  if (new Set(value.scope.institutionIds).size !== value.scope.institutionIds.length) return false;
  if (value.scope.mode === 'NONE' && value.scope.institutionIds.length > 0) return false;
  if (typeof value.scope.platformFunctionGranted !== 'boolean') return false;
  if (
    !Array.isArray(value.supportedReferenceForms) ||
    !value.supportedReferenceForms.every(isText) ||
    new Set(value.supportedReferenceForms).size !== value.supportedReferenceForms.length
  )
    return false;
  const ids = new Set<string>();
  return value.items.every((record: any) => {
    if (!isRecord(record) || !isText(record.id) || ids.has(record.id)) return false;
    ids.add(record.id);
    return (
      isTextOrNull(record.reference) &&
      isTextOrNull(record.description) &&
      isText(record.status) &&
      isCurrency(record.currency) &&
      isText(record.accountingUnit) &&
      isMinor(record.totalMinor) &&
      Number.isSafeInteger(record.lineCount) &&
      record.lineCount >= 2 &&
      validInstitution(record.institution) &&
      validSourceLink(record.source) &&
      validReversalState(record.reversal, record.id) &&
      isDateText(record.createdAt) &&
      isDateText(record.postedAt) &&
      Date.parse(record.postedAt) >= Date.parse(record.createdAt)
    );
  });
}

const SOURCE_NAMES: Record<string, string> = {
  TRANSFER: 'Transfer to MonieNaija',
  WALLET_TO_BANK: 'Transfer to a bank',
  BANK_TO_WALLET: 'Money received from a bank',
  CUSTOMER_FUNDING: 'Money added by staff',
  CASH_IN: 'Cash paid in with an agent',
  CASH_OUT: 'Cash paid out by an agent',
  CASH_TO_CASH: 'Cash sent for pickup',
  DEPOSIT: 'Cash paid in with an agent',
  WITHDRAWAL: 'Cash paid out by an agent',
  AGENT_FUNDING: 'Money added to an agent',
  AGENT_DEFUNDING: 'Money taken back from an agent',
};
function sourceName(type: string): string {
  return SOURCE_NAMES[type] ?? plainWords(type);
}

/** Source links are server-labelled; an absent link stays explicit rather than guessed. */
export function describeSource(source: JournalSourceLink | null): string {
  if (!source) return 'Not linked to a transaction';
  return `${sourceName(source.type)} · ${shortReference(source.reference || source.id)}`;
}

function canVerifyReversal(journal: Journal): boolean {
  return (
    journal.lines.some((line) => line.direction === 'DEBIT') &&
    journal.lines.some((line) => line.direction === 'CREDIT')
  );
}
function matchesReversedLines(original: JournalLine[], reversed: JournalLine[]): boolean {
  const signature = (line: JournalLine, invert: boolean) =>
    JSON.stringify([
      line.accountId,
      invert ? (line.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT') : line.direction,
      BigInt(line.amountMinor).toString(),
    ]);
  const expected = original.map((line) => signature(line, true)).sort();
  const actual = reversed.map((line) => signature(line, false)).sort();
  return (
    expected.length === actual.length && expected.every((line, index) => line === actual[index])
  );
}

export interface LedgerOperationsScreenProps {
  onLedgerGuardChange?: (guarded: boolean, busy: boolean) => void;
  /** Deep link from a transaction: audit this journal record on open. */
  initialJournalId?: string;
  /** Deep link from a transaction/reconciliation break: prefill the record search reference. */
  initialReference?: string;
}

const ACCOUNT_WORDS: Record<string, string> = {
  ASSET: 'Money we hold',
  LIABILITY: 'Money we owe',
  EXPENSE: 'Costs',
  REVENUE: 'Income',
  EQUITY: 'Owners’ funds',
};

/** Why an entry can or cannot be reversed, by the server's reason code. */
const REVERSAL_WORDS: Record<string, string> = {
  ELIGIBLE_TO_REQUEST: 'This entry can be reversed. Ask for it below.',
  LEDGER_VIEW_REQUIRED: 'Your role cannot see this entry.',
  JOURNAL_IS_A_REVERSAL: 'This entry is itself a reversal, so it cannot be reversed again.',
  ALREADY_REVERSED: 'This entry has already been reversed.',
  JOURNAL_NOT_POSTED: 'This entry is not complete, so it cannot be reversed.',
  PROVIDER_RECOVERY_REQUIRED:
    'The bank has already handled this payment. Fix it under Bank transfers instead.',
  APPROVAL_PENDING: 'A reversal has been asked for. A finance controller must approve it.',
  APPROVED_AWAITING_EXECUTION: 'The reversal is approved. You can carry it out now.',
  APPROVED_EXECUTOR_REQUIRED:
    'The reversal is approved. The finance controller who approved it must carry it out.',
  PREVIOUS_REQUEST_CLOSED: 'The last request for this entry is closed. Send a new one if needed.',
  REQUEST_ENTITLEMENT_REQUIRED: 'Your role cannot ask for a reversal.',
  READ_ONLY_PRINCIPAL: 'Your role can only look here.',
};
const NEXT_STEP_WORDS: Record<string, string> = {
  NONE: 'Nothing to do',
  REQUEST_REVERSAL: 'You can ask for a reversal',
  AWAIT_APPROVAL: 'Waiting for approval',
  EXECUTE_REVERSAL: 'Ready to carry out',
};

export const LedgerOperationsScreen: React.FC<LedgerOperationsScreenProps> = ({
  onLedgerGuardChange,
  initialJournalId,
  initialReference,
}) => {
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
  return (
    <LedgerWorkspace
      key={key}
      principal={principal}
      onLedgerGuardChange={onLedgerGuardChange}
      initialJournalId={initialJournalId}
      initialReference={initialReference}
    />
  );
};
const LedgerWorkspace: React.FC<{
  principal: ReturnType<typeof useAuthStore.getState>['principal'];
  onLedgerGuardChange?: (guarded: boolean, busy: boolean) => void;
  initialJournalId?: string;
  initialReference?: string;
}> = ({ principal, onLedgerGuardChange, initialJournalId, initialReference }) => {
  const generations = useRef({ accounts: 0, journal: 0, reversal: 0, recordSearch: 0 });
  useEffect(
    () => () => {
      generations.current.accounts++;
      generations.current.journal++;
      generations.current.reversal++;
      generations.current.recordSearch++;
    },
    [],
  );
  const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
  const [searchCurrency, setSearchCurrency] = useState('');
  const [accountQuery, setAccountQuery] = useState('');
  const [selectedAccount, setSelectedAccount] = useState<LedgerAccount | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // Journal Search & Detail State
  const [searchJournalId, setSearchJournalId] = useState('');
  const [journal, setJournal] = useState<Journal | null>(null);
  const [journalError, setJournalError] = useState('');
  const [journalLoading, setJournalLoading] = useState(false);
  const [journalDetail, setJournalDetail] = useState<LedgerJournalDetail | null>(null);
  const [journalDetailError, setJournalDetailError] = useState('');
  const [eligibility, setEligibility] = useState<ReversalEligibility | null>(null);
  const detailGeneration = useRef(0);

  // Ledger record search state (server-side listing; no journal UUID required).
  const [recordReference, setRecordReference] = useState(initialReference ?? '');
  const [recordFrom, setRecordFrom] = useState('');
  const [recordTo, setRecordTo] = useState('');
  const [recordResults, setRecordResults] = useState<JournalSearchResponse | null>(null);
  const [recordSearchError, setRecordSearchError] = useState('');
  const [recordSearchLoading, setRecordSearchLoading] = useState(false);
  const [recordSearchValidation, setRecordSearchValidation] = useState<string[]>([]);
  const [appliedRecordSearch, setAppliedRecordSearch] = useState<string[]>([]);

  // Reversal Form State
  const [reversalReason, setReversalReason] = useState('');
  const [reversalApprovalId, setReversalApprovalId] = useState('');
  const [reversalError, setReversalError] = useState('');
  const [reversalSuccess, setReversalSuccess] = useState('');
  /*
   * F11 — Reversal recorded. A structured record of the accounting result so both journals and
   * the original business instruction stay inspectable after the reversal completes. The
   * unstructured reversalSuccess sentence stays authoritative for screen readers and existing
   * regression tests; this card is additive context derived strictly from the API receipts.
   */
  const [reversalRecord, setReversalRecord] = useState<{
    kind: 'executed' | 'requested';
    originalJournalId: string;
    originalReference: string | null;
    compensatingJournalId?: string;
    approvalId?: string;
    reason?: string;
    amountMinor?: string;
    currency?: string;
  } | null>(null);
  const [reversalLoading, setReversalLoading] = useState(false);
  const reversalLock = useRef(false);
  const [reversalReviews, setReversalReviews] = useState<
    Record<string, 'uncertain' | 'requested' | 'executed'>
  >({});
  const [reviewedJournalReads, setReviewedJournalReads] = useState<Record<string, boolean>>({});
  const [reviewReadLoading, setReviewReadLoading] = useState(false);
  const [confirmReversal, setConfirmReversal] = useState(false);
  const [confirmClearDraft, setConfirmClearDraft] = useState(false);
  const ledgerGuard =
    reversalLoading ||
    confirmReversal ||
    confirmClearDraft ||
    Boolean(reversalReason.trim() || reversalApprovalId.trim()) ||
    Object.keys(reversalReviews).length > 0;
  useEffect(() => {
    onLedgerGuardChange?.(ledgerGuard, reversalLoading);
  }, [onLedgerGuardChange, ledgerGuard, reversalLoading]);
  useEffect(() => () => onLedgerGuardChange?.(false, false), [onLedgerGuardChange]);
  useEffect(() => {
    if (!ledgerGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [ledgerGuard]);

  const reviewCancelRef = useRef<HTMLButtonElement>(null);
  const reviewTriggerRef = useRef<HTMLButtonElement>(null);
  const returnReviewFocus = useRef(false);
  useEffect(() => {
    if (confirmReversal) reviewCancelRef.current?.focus();
    else if (returnReviewFocus.current) {
      returnReviewFocus.current = false;
      reviewTriggerRef.current?.focus();
    }
  }, [confirmReversal]);

  const hasFn = (code: string) => principal?.scopes.includes(code) ?? false;
  // The account/journal read endpoints require ledger.view; a role label or write grant does not
  // substitute for that route function.
  const canViewLedger = hasFn('ledger.view');
  // Maker request endpoint requires ledger.reverse (legacy finance:prepare/ledger.post alone do
  // not authorize this route).
  const isPreparer = hasFn('ledger.reverse') && !principal?.readOnlyPrincipal;
  // The backend reversal executor explicitly accepts a FINANCE_CONTROLLER role or
  // privileged:execute; keep this UI condition in lockstep with that source policy.
  const isController =
    !principal?.readOnlyPrincipal &&
    (principal?.roles.includes('FINANCE_CONTROLLER') === true || hasFn('privileged:execute'));

  // POSTED is not sufficient: a settled external transfer (or a journal with an inverse)
  // is still POSTED. Never offer a write until the scoped eligibility read agrees.
  const actionable =
    eligibility?.eligible === true &&
    eligibility.journalId === journal?.id &&
    (isController
      ? eligibility.permissions.canExecute && eligibility.nextAction === 'EXECUTE_REVERSAL'
      : isPreparer &&
        eligibility.permissions.canRequest &&
        eligibility.nextAction === 'REQUEST_REVERSAL');

  const canViewTransactionHistory = hasFn('transaction.view');
  const transactionHistoryResolution = journalDetail
    ? resolveTransactionHistoryLink(journalDetail.source, journalDetail)
    : null;
  /*
   * Arena 3 / B11 usability slice. A Wallet to Bank journal names its source transaction in operator
   * language and offers a direct way back ("Back to Wallet-to-Bank transfer"). Every other source
   * type keeps the existing wording and link label, so no other journey changes.
   */
  const walletToBankSource =
    journalDetail?.source?.type === 'WALLET_TO_BANK' ? journalDetail.source : null;

  const fetchAccounts = async () => {
    if (!canViewLedger) {
      setIsLoading(false);
      return;
    }
    const request = ++generations.current.accounts;
    setIsLoading(true);
    setAccounts([]);
    setSelectedAccount(null);
    setError('');
    try {
      // GET /ledger/accounts
      const query = searchCurrency ? `?currency=${searchCurrency}` : '';
      const list = await ApiClient.get<LedgerAccount[]>(`/ledger/accounts${query}`);
      if (request !== generations.current.accounts) return;
      if (
        Array.isArray(list) &&
        new Set(list.map((a) => a?.id)).size !== list.length &&
        list.every((a) => a && typeof a.id === 'string')
      )
        throw new Error('The same account appears twice. Please check.');
      if (!validLedgerAccountList(list, searchCurrency))
        throw new Error('The accounts could not be read.');
      setAccounts(list);
    } catch (err: any) {
      if (request === generations.current.accounts)
        setError(err?.message || 'The accounts could not be loaded.');
    } finally {
      if (request === generations.current.accounts) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (canViewLedger) fetchAccounts();
    else setIsLoading(false);
  }, [searchCurrency, canViewLedger]);

  const loadJournal = async (rawId: string) => {
    if (
      !canViewLedger ||
      reversalLoading ||
      reviewReadLoading ||
      reversalLock.current ||
      confirmReversal ||
      confirmClearDraft ||
      Boolean(reversalReason.trim()) ||
      Boolean(reversalApprovalId.trim())
    )
      return;
    const id = rawId.trim();
    if (!id) {
      setJournalError('Choose a record');
      return;
    }
    const request = ++generations.current.journal;
    const detailRequest = ++detailGeneration.current;
    setJournalError('');
    setJournal(null);
    setJournalDetail(null);
    setEligibility(null);
    setJournalDetailError('');
    setJournalLoading(true);
    setReversalSuccess('');
    setReversalRecord(null);
    setReversalError('');

    try {
      // GET /ledger/journals/:id
      const res = await ApiClient.get<Journal>(`/ledger/journals/${encodeURIComponent(id)}`);
      if (request !== generations.current.journal) return;
      if (!validJournal(res, id)) throw new Error('The record could not be read.');
      setJournal(res);
      void loadJournalContext(id, detailRequest, request);
    } catch (err: any) {
      if (request === generations.current.journal)
        setJournalError(err?.message || 'Record not found.');
    } finally {
      if (request === generations.current.journal) setJournalLoading(false);
    }
  };

  /**
   * Institution attribution, source-transaction link, enriched posting lines and the server's
   * reversal eligibility. These are display inputs only: the governed reversal workflow above
   * still decides and records every action.
   */
  const loadJournalContext = async (id: string, detailRequest: number, request: number) => {
    const [detail, eligible] = await Promise.allSettled([
      FinanceOperationsApi.journal(id),
      FinanceOperationsApi.reversalEligibility(id),
    ]);
    if (detailRequest !== detailGeneration.current || request !== generations.current.journal)
      return;
    if (detail.status === 'fulfilled' && validJournalDetail(detail.value))
      setJournalDetail(detail.value);
    else
      setJournalDetailError(
        `We could not find what this record belongs to: ${
          ((detail as PromiseRejectedResult).reason as any)?.message ?? 'The server did not answer.'
        }`,
      );
    if (
      eligible.status === 'fulfilled' &&
      validEligibility(eligible.value) &&
      eligible.value.journalId === id
    )
      setEligibility(eligible.value);
    else
      setJournalDetailError(
        (current) =>
          current ||
          `We could not tell if this can be reversed: ${
            ((eligible as PromiseRejectedResult).reason as any)?.message ??
            'Finance operations service unavailable.'
          }`,
      );
  };

  const refreshContext = (id: string) => {
    setEligibility(null);
    setJournalDetail(null);
    setJournalDetailError('');
    return loadJournalContext(id, ++detailGeneration.current, generations.current.journal);
  };

  // The latest entries are the usual starting point, so show them without being asked.
  const loadedLatest = useRef(false);
  useEffect(() => {
    if (!canViewLedger || loadedLatest.current) return;
    loadedLatest.current = true;
    void handleRecordSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewLedger]);

  const handleOpenRecord = (record: LedgerJournalSummary) => {
    setSearchJournalId(record.id);
    setReversalSuccess('');
    void loadJournal(record.id);
  };

  const handleRecordSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (
      !canViewLedger ||
      recordSearchLoading ||
      reversalLoading ||
      reviewReadLoading ||
      reversalLock.current ||
      confirmReversal ||
      confirmClearDraft ||
      Boolean(reversalReason.trim()) ||
      Boolean(reversalApprovalId.trim())
    ) {
      if (Boolean(reversalReason.trim()) || Boolean(reversalApprovalId.trim()))
        setRecordSearchError('Clear what you typed about the reversal first.');
      return;
    }
    if (recordFrom && recordTo && recordFrom > recordTo) {
      setRecordSearchValidation(['The start date must not be after the end date.']);
      return;
    }
    setRecordSearchValidation([]);
    const request = ++generations.current.recordSearch;
    setAppliedRecordSearch([
      recordReference.trim() ? `Reference: ${recordReference.trim()}` : 'Reference: any',
      recordFrom ? `From: ${recordFrom}` : 'From: any',
      recordTo ? `To: ${recordTo}` : 'To: any',
    ]);
    setRecordSearchLoading(true);
    setRecordSearchError('');
    setRecordResults(null);
    try {
      const response = await FinanceOperationsApi.searchJournals({
        reference: recordReference,
        from: recordFrom || undefined,
        to: recordTo || undefined,
        limit: 50,
      });
      if (request !== generations.current.recordSearch) return;
      if (!validJournalSearch(response)) throw new Error('The search could not be read.');
      setRecordResults(response);
    } catch (err: any) {
      if (request === generations.current.recordSearch)
        setRecordSearchError(err?.message || 'The search did not work.');
    } finally {
      if (request === generations.current.recordSearch) setRecordSearchLoading(false);
    }
  };

  const handleLoadApproval = () => {
    if (!actionable || !eligibility?.approval || eligibility.nextAction !== 'EXECUTE_REVERSAL')
      return;
    if (reversalLoading || confirmReversal || confirmClearDraft) return;
    setReversalApprovalId(eligibility.approval.approvalId);
    setReversalReason(eligibility.approval.reason);
    setReversalError('');
  };

  useEffect(() => {
    if (!canViewLedger) return;
    if (!initialJournalId) return;
    setSearchJournalId(initialJournalId);
    void loadJournal(initialJournalId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewLedger, initialJournalId]);

  const refreshJournalForReview = async () => {
    if (!journal || !reversalReviews[journal.id] || reviewReadLoading || reversalLock.current)
      return;
    const id = journal.id;
    const request = ++generations.current.journal;
    setReviewReadLoading(true);
    setJournalError('');
    try {
      const refreshed = await ApiClient.get<Journal>(`/ledger/journals/${encodeURIComponent(id)}`);
      if (request !== generations.current.journal) return;
      if (!validJournal(refreshed, id)) throw new Error('The record could not be refreshed.');
      setJournal(refreshed);
      void refreshContext(id);
      setReviewedJournalReads((current) => ({ ...current, [id]: true }));
    } catch (err: any) {
      if (request === generations.current.journal) {
        setReviewedJournalReads((current) => ({ ...current, [id]: false }));
        setJournalError(
          `The record could not be refreshed: ${err?.message || 'The server did not answer.'}`,
        );
      }
    } finally {
      if (request === generations.current.journal) setReviewReadLoading(false);
    }
  };

  const handleReverseJournal = async () => {
    if (
      !canViewLedger ||
      !journal ||
      reversalLoading ||
      reversalLock.current ||
      !confirmReversal ||
      !actionable ||
      reversalReviews[journal.id] ||
      (!isPreparer && !isController)
    )
      return;
    if (
      !reversalReason.trim() ||
      reversalReason.trim().length > 500 ||
      journal.status !== 'POSTED' ||
      journal.reversalOfJournalId ||
      (isController && !canVerifyReversal(journal))
    )
      return;
    if (isController && !reversalApprovalId.trim()) {
      setReversalSuccess('');
      setReversalError(
        'There is no approved request for this entry yet. Use the approval above when it is ready.',
      );
      return;
    }
    reversalLock.current = true;
    setConfirmReversal(false);
    const generation = ++generations.current.reversal;
    const journalId = journal.id;
    setReversalError('');
    setReversalSuccess('');
    setReversalLoading(true);

    try {
      if (isController && !globalThis.crypto?.getRandomValues)
        throw new Error('Your browser could not prepare this. Use another browser.');
      const idempotencyKey = isController
        ? `rev-${journal.id}-${Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (value) => value.toString(16).padStart(2, '0')).join('')}`
        : '';
      if (isController) {
        // Checker-execution (P0-B): consumes the APPROVED maker-checker request. The reason
        // must match the approved maker request exactly — it is fingerprint-bound server-side.
        const receipt = await ApiClient.post<Journal>(
          `/ledger/journals/${encodeURIComponent(journalId)}/reversal`,
          {
            idempotencyKey,
            reason: reversalReason.trim(),
            approvalId: reversalApprovalId.trim(),
          },
          {
            idempotencyKey,
          },
        );
        if (generation !== generations.current.reversal) return;
        if (
          !receipt ||
          typeof receipt.id !== 'string' ||
          !receipt.id.trim() ||
          receipt.id === journalId ||
          !validJournal(receipt, receipt.id) ||
          receipt.status !== 'POSTED' ||
          receipt.reversalOfJournalId !== journalId ||
          receipt.idempotencyKey !== idempotencyKey ||
          receipt.currency !== journal.currency ||
          receipt.accountingUnit !== journal.accountingUnit ||
          !matchesReversedLines(journal.lines, receipt.lines)
        )
          throw new Error('We could not confirm the reversal. Refresh and check.');
        setReviewedJournalReads((current) => ({ ...current, [journalId]: false }));
        setReversalReviews((current) => ({ ...current, [journalId]: 'executed' }));
        setReversalSuccess('The record has been reversed.');
        setReversalRecord({
          kind: 'executed',
          originalJournalId: journalId,
          originalReference: journal.reference ?? null,
          compensatingJournalId: receipt.id,
          approvalId: reversalApprovalId.trim(),
          reason: reversalReason.trim(),
          amountMinor: receipt.lines
            .filter((line) => line.direction === 'DEBIT')
            .reduce((acc, line) => acc + BigInt(line.amountMinor), 0n)
            .toString(),
          currency: receipt.currency,
        });
        setReversalReason('');
        setReversalApprovalId('');

        void refreshContext(journalId);
        // Re-read the original; its POSTED state alone cannot confirm eligibility.
        try {
          const res = await ApiClient.get<Journal>(
            `/ledger/journals/${encodeURIComponent(journalId)}`,
          );
          if (generation !== generations.current.reversal) return;
          if (!validJournal(res, journalId)) throw new Error('The record could not be refreshed.');
          setJournal(res);
          void fetchAccounts();
        } catch (refreshError: any) {
          if (generation === generations.current.reversal) {
            setJournal(null);
            setJournalError(
              `It was reversed, but the page could not be refreshed: ${refreshError?.message || 'The server did not answer.'}`,
            );
          }
        }
      } else if (isPreparer) {
        // Maker request (P0-B): the backend computes the deterministic action fingerprint of the
        // ACTUAL reversal request (LEDGER_JOURNAL_REVERSAL / LEDGER_JOURNAL) — the client never
        // supplies one. The result is a PENDING maker-checker request a FINANCE_CONTROLLER must
        // independently approve before it can be executed.
        const request = await ApiClient.post<{
          approvalId: string;
          actionFingerprint: string;
          status: string;
          resourceId: string;
          actionType: string;
          resourceType: string;
        }>(`/ledger/journals/${encodeURIComponent(journalId)}/reversal-request`, {
          reason: reversalReason.trim(),
        });
        if (generation !== generations.current.reversal) return;
        if (
          !request ||
          typeof request.approvalId !== 'string' ||
          !request.approvalId ||
          request.status !== 'REQUESTED' ||
          request.actionType !== 'LEDGER_JOURNAL_REVERSAL' ||
          request.resourceType !== 'LEDGER_JOURNAL' ||
          request.resourceId !== journalId ||
          typeof request.actionFingerprint !== 'string' ||
          !request.actionFingerprint
        )
          throw new Error('We could not confirm the request. Refresh and check.');
        setReviewedJournalReads((current) => ({ ...current, [journalId]: false }));
        setReversalReviews((current) => ({ ...current, [journalId]: 'requested' }));
        setReversalSuccess(`Sent for approval. A finance controller must approve it.`);
        setReversalRecord({
          kind: 'requested',
          originalJournalId: journalId,
          originalReference: journal.reference ?? null,
          approvalId: request.approvalId,
          reason: reversalReason.trim(),
        });
        setReversalReason('');
        void refreshContext(journalId);
      } else {
        throw new Error('Your role cannot do this.');
      }
    } catch (err: any) {
      if (generation === generations.current.reversal) {
        setReviewedJournalReads((current) => ({ ...current, [journalId]: false }));
        if ([400, 403, 404, 409, 422].includes(err?.status)) {
          setReversalError(`That did not work: ${err.message}`);
          void refreshContext(journalId);
          return;
        }
        setReversalReviews((current) => ({ ...current, [journalId]: 'uncertain' }));
        setReversalError(
          `We could not confirm the reversal. Check the record before you try again. ${err?.message || 'The server did not answer.'}`,
        );
      }
    } finally {
      reversalLock.current = false;
      if (generation === generations.current.reversal) setReversalLoading(false);
    }
  };

  if (!canViewLedger) {
    return (
      <div className="mn-operational" style={styles.container}>
        <DeniedState
          title="Your role cannot see accounting records"
          description="Your role cannot see accounting records."
          requiredFunction="ledger.view"
        />
      </div>
    );
  }

  const matchingAccounts = accounts.filter((account) =>
    `${account.name} ${account.code}`
      .toLocaleLowerCase()
      .includes(accountQuery.trim().toLocaleLowerCase()),
  );

  /*
   * F08 / F17 — Posted journal composition. The frame separates the journal's origin, status and
   * accounting unit from the debit/credit postings, and states the balance as a single equation.
   * Totals are computed from the exact server minor units in BigInt — never from a float.
   */
  const postingLines = journal
    ? journalDetail
      ? journalDetail.lines.map((l) => ({
          key: l.id,
          label: shortReference(l.accountName),
          sub: `${l.accountType} · ${l.institutionalScope}${l.institutionId ? ` · ${l.institutionId}` : ''}`,
          direction: l.direction,
          amountMinor: l.amountMinor,
          currency: l.currency,
        }))
      : (journal.lines || []).map((l) => ({
          key: l.id,
          label: l.accountId,
          sub: '',
          direction: l.direction,
          amountMinor: l.amountMinor,
          currency: journal.currency,
        }))
    : [];
  const postingCurrency = journal?.currency ?? 'NGN';
  const debitTotal = postingLines
    .filter((l) => l.direction === 'DEBIT')
    .reduce((acc, l) => acc + BigInt(l.amountMinor), 0n);
  const creditTotal = postingLines
    .filter((l) => l.direction === 'CREDIT')
    .reduce((acc, l) => acc + BigInt(l.amountMinor), 0n);
  const postingBalanced = postingLines.length > 0 && debitTotal === creditTotal;

  return (
    <div className="mn-operational mn-ledger" style={styles.container}>
      <PageHeader
        breadcrumb={['Finance', 'Accounting records']}
        title="Accounting records"
        description="Every movement of money, as it was written in the books. Mistakes are corrected with a reversal, never by editing."
      />
      {Object.values(reversalReviews).includes('uncertain') && (
        <div role="status" style={styles.gapWarning}>
          We could not confirm your last reversal. Open the entry again and check it before you
          retry.
        </div>
      )}

      {error && (
        <ErrorState
          description={error}
          retryLabel="Try again"
          onRetry={() => void fetchAccounts()}
        />
      )}

      <section
        className="mn-ledger__panel"
        aria-label="Search accounting records"
        data-testid="ledger-record-search"
        style={styles.recordSearchPanel}
      >
        <p className="mn-ledger__eyebrow">FIND</p>
        <h2 style={styles.sectionTitle}>Find an entry</h2>
        <p className="mn-ledger__hint">
          Type the reference from the transaction, or leave it empty to see the latest entries.
        </p>
        <form onSubmit={handleRecordSearch} style={styles.recordSearchForm}>
          <div style={styles.inputGroup}>
            <label htmlFor="ledger-record-reference" style={styles.label}>
              Reference
            </label>
            <input
              id="ledger-record-reference"
              data-testid="ledger-record-reference"
              type="text"
              style={{ ...styles.input, flex: 'none' }}
              placeholder="For example 000108"
              value={recordReference}
              onChange={(e) => {
                setRecordReference(e.target.value);
                setRecordResults(null);
                setRecordSearchError('');
                setRecordSearchValidation([]);
              }}
              disabled={recordSearchLoading}
            />
          </div>
          <div style={styles.inputGroup}>
            <label htmlFor="ledger-record-from" style={styles.label}>
              From date
            </label>
            <input
              id="ledger-record-from"
              data-testid="ledger-record-from"
              type="date"
              style={{ ...styles.input, flex: 'none' }}
              value={recordFrom}
              onChange={(e) => {
                setRecordFrom(e.target.value);
                setRecordResults(null);
                setRecordSearchError('');
                setRecordSearchValidation([]);
              }}
              disabled={recordSearchLoading}
            />
          </div>
          <div style={styles.inputGroup}>
            <label htmlFor="ledger-record-to" style={styles.label}>
              To date
            </label>
            <input
              id="ledger-record-to"
              data-testid="ledger-record-to"
              type="date"
              style={{ ...styles.input, flex: 'none' }}
              value={recordTo}
              onChange={(e) => {
                setRecordTo(e.target.value);
                setRecordResults(null);
                setRecordSearchError('');
                setRecordSearchValidation([]);
              }}
              disabled={recordSearchLoading}
            />
          </div>
          <button
            type="submit"
            data-testid="ledger-record-search-submit"
            style={styles.searchBtn}
            disabled={recordSearchLoading || !canViewLedger}
          >
            {recordSearchLoading ? 'Searching…' : 'Search'}
          </button>
        </form>

        {!canViewLedger && (
          <div role="note" style={styles.gapWarning}>
            Your role cannot read accounting records.
          </div>
        )}
        {recordSearchValidation.length > 0 && (
          <ValidationState
            issues={recordSearchValidation.map((message) => ({
              field: 'Dates',
              message,
              fieldId: 'ledger-record-from',
            }))}
          />
        )}
        {recordSearchLoading && <LoadingState label="Searching…" rows={3} />}
        {recordSearchError && (
          <div data-testid="ledger-record-error">
            <ErrorState
              description={recordSearchError}
              retryLabel="Try again"
              onRetry={() => void handleRecordSearch()}
            />
          </div>
        )}

        {recordResults && (
          <div data-testid="ledger-record-results" style={styles.recordResults}>
            <p style={styles.recordResultsMeta}>
              {recordResults.total} {recordResults.total === 1 ? 'entry' : 'entries'} from{' '}
              {lagosDate(recordResults.range.from)} to {lagosDate(recordResults.range.to)}
            </p>
            {recordResults.scope.mode === 'NONE' && (
              <div role="note" style={styles.gapWarning}>
                You are not linked to an institution yet, so you may not see every entry.
              </div>
            )}
            {recordResults.items.length === 0 ? (
              <div data-testid="ledger-record-empty">
                <EmptyState
                  title="No entry found"
                  description="Check the reference and the dates."
                />
              </div>
            ) : (
              <div style={styles.linesTableWrapper} role="region" aria-label="Results" tabIndex={0}>
                <table style={styles.table}>
                  <thead>
                    <tr style={styles.thRow}>
                      <th style={styles.th}>Reference</th>
                      <th style={styles.th}>Institution</th>
                      <th style={styles.th}>What for</th>
                      <th style={styles.th}>Status</th>
                      <th style={styles.th}>Total</th>
                      <th style={styles.th}>Date</th>
                      <th style={styles.th}>Open</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recordResults.items.map((record) => (
                      <tr key={record.id} style={styles.tableRow}>
                        <td style={styles.td}>
                          <code title={record.reference ?? undefined}>
                            {shortReference(record.source?.reference || record.reference) ||
                              'No reference'}
                          </code>
                        </td>
                        <td style={styles.td}>{record.institution?.name ?? 'MonieNaija'}</td>
                        <td style={styles.td}>
                          {/^Bank transfer fee/.test(record.description ?? '')
                            ? record.description
                            : record.source
                              ? sourceName(record.source.type)
                              : 'Not linked to a transaction'}
                        </td>
                        <td style={styles.td}>
                          {plainWords(record.status)}
                          {record.reversal.kind !== 'NORMAL' && (
                            <div style={styles.recordSubId}>
                              {record.reversal.kind === 'IS_REVERSAL'
                                ? 'This is a reversal'
                                : 'Already reversed'}
                            </div>
                          )}
                        </td>
                        <td style={styles.td}>
                          {formatFinancialAmount(record.totalMinor, record.currency)}
                        </td>
                        <td style={styles.td}>{lagosDateTime(record.postedAt)}</td>
                        <td style={styles.td}>
                          <button
                            type="button"
                            data-testid={`ledger-record-open-${record.id}`}
                            className="mn-ledger__detail-button"
                            onClick={() => handleOpenRecord(record)}
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <div style={styles.splitLayout}>
        {/* Journal Inspection & Reversals */}
        <section className="mn-ledger__panel" style={styles.rightSection} aria-label="This record">
          <p className="mn-ledger__eyebrow">ACCOUNTING RECORD</p>
          <h2 style={styles.sectionTitle}>Entry details and reversal</h2>

          {!journal && !journalLoading ? (
            <p className="mn-ledger__hint">Open an entry from the list above to see it here.</p>
          ) : null}

          {(reversalReason.trim() || reversalApprovalId.trim()) &&
            !reversalLoading &&
            !confirmReversal && (
              <div role="note">
                You have started a reversal. Finish it or clear it before opening another entry.{' '}
                {!confirmClearDraft ? (
                  <button type="button" onClick={() => setConfirmClearDraft(true)}>
                    Clear
                  </button>
                ) : (
                  <span>
                    Clear what you typed?{' '}
                    <button type="button" onClick={() => setConfirmClearDraft(false)}>
                      Keep it
                    </button>{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setReversalReason('');
                        setReversalApprovalId('');
                        setConfirmClearDraft(false);
                      }}
                    >
                      Clear
                    </button>
                  </span>
                )}
              </div>
            )}
          {journalError && (
            <div style={styles.errorBox} role="alert">
              {journalError}
            </div>
          )}
          {reversalError && (
            <div style={styles.errorBox} role="alert">
              {reversalError}
            </div>
          )}
          {reversalSuccess && (
            <div style={styles.successBox} role="status">
              {reversalSuccess}
            </div>
          )}

          {/*
            F11 — Reversal recorded. Keeps both journals and the original business instruction
            available after reload; the accounting compensation is never reported as external
            refund delivery.
          */}
          {reversalRecord && (
            <section
              className="mn-ledger__recorded"
              aria-label="Reversal recorded"
              data-testid="reversal-recorded"
            >
              <h3 className="mn-ledger__recorded-title">Reversal recorded</h3>
              <p className="mn-ledger__recorded-lede">Both entries stay in the books.</p>
              <div className="mn-ledger__recorded-card">
                <p className="mn-ledger__recorded-head">What was saved</p>
                <dl className="mn-ledger__recorded-rows">
                  <div>
                    <dt>First entry</dt>
                    <dd>
                      <code>
                        {shortReference(reversalRecord.originalReference) || 'No reference'}
                      </code>{' '}
                      <span className="mn-ledger__recorded-note">not changed</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Reversal entry</dt>
                    <dd>
                      {reversalRecord.kind === 'executed' &&
                      reversalRecord.compensatingJournalId ? (
                        <>
                          <span className="mn-ledger__recorded-pill">Recorded</span>
                        </>
                      ) : (
                        <span className="mn-ledger__recorded-note">After approval</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Amount reversed</dt>
                    <dd>
                      {reversalRecord.kind === 'executed' &&
                      reversalRecord.amountMinor &&
                      reversalRecord.currency
                        ? formatFinancialAmount(reversalRecord.amountMinor, reversalRecord.currency)
                        : 'After approval'}
                    </dd>
                  </div>
                  <div>
                    <dt>Approval</dt>
                    <dd>
                      {reversalRecord.kind === 'executed'
                        ? 'Approved by a second person'
                        : 'Waiting for a finance controller'}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="mn-ledger__recorded-aside" role="note">
                <strong>This corrects the books only</strong>
                <p>It does not send money to a bank or hand over cash.</p>
              </div>
              <div className="mn-ledger__recorded-actions">
                <button
                  type="button"
                  className="mn-ledger__detail-button"
                  onClick={() => {
                    if (reversalRecord.compensatingJournalId) {
                      void loadJournal(reversalRecord.compensatingJournalId);
                    }
                  }}
                  disabled={!reversalRecord.compensatingJournalId}
                >
                  Open the reversal
                </button>
                <button
                  type="button"
                  className="mn-ledger__detail-button"
                  onClick={() => {
                    void loadJournal(reversalRecord.originalJournalId);
                  }}
                >
                  Open the first entry
                </button>
              </div>
            </section>
          )}

          {journal && (
            <div style={styles.journalCard}>
              <section className="mn-ledger__posted" aria-label="Entry">
                <h3 className="mn-ledger__posted-title">
                  {/* The system's own description of agent cash carries record keys, so it is not shown. */}
                  {/→/.test(journal.description ?? '')
                    ? journalDetail?.source
                      ? sourceName(journalDetail.source.type)
                      : 'Entry'
                    : journal.description || shortReference(journal.reference) || 'Entry'}
                </h3>
                <dl className="th-facts">
                  <div>
                    <dt>Reference</dt>
                    <dd>
                      {shortReference(journalDetail?.source?.reference || journal.reference) ||
                        'None'}
                    </dd>
                  </div>
                  <div>
                    <dt>What for</dt>
                    <dd>
                      {journalDetail?.source
                        ? sourceName(journalDetail.source.type)
                        : 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt>Institution</dt>
                    <dd>{journalDetail?.institution?.name ?? 'MonieNaija'}</dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>
                      {journalDetail?.reversal.kind === 'IS_REVERSAL'
                        ? 'This entry reverses another one'
                        : journalDetail?.reversal.kind === 'REVERSED'
                          ? 'Reversed'
                          : plainWords(journal.status)}
                    </dd>
                  </div>
                </dl>
              </section>

              {journalDetail?.source &&
              transactionHistoryResolution?.available &&
              canViewTransactionHistory ? (
                <p>
                  <a
                    href={transactionHistoryLink(
                      transactionHistoryResolution.target.type,
                      transactionHistoryResolution.target.id,
                    )}
                    data-testid="open-unified-transaction-detail"
                    className="mn-ledger__detail-button"
                  >
                    Open the transaction
                  </a>
                </p>
              ) : null}

              {journalDetailError && (
                <div role="note" style={styles.gapWarning} data-testid="ledger-detail-error">
                  {journalDetailError}
                </div>
              )}

              {eligibility && (
                <div style={styles.eligibilityBox} data-testid="reversal-eligibility">
                  <p style={styles.eligibilityHead}>
                    <strong data-testid="reversal-next-action">
                      {NEXT_STEP_WORDS[eligibility.nextAction] ?? eligibility.nextActionLabel}
                    </strong>
                  </p>
                  <p style={styles.gapText}>
                    {REVERSAL_WORDS[eligibility.reasonCode] ?? plainWords(eligibility.reasonCode)}
                  </p>
                  {eligibility.approval && (
                    <div style={styles.approvalBox} data-testid="reversal-approval">
                      <p>
                        A reversal was requested on {lagosDate(eligibility.approval.requestedAt)}.
                        It is{' '}
                        <strong>{plainWords(eligibility.approval.status).toLowerCase()}</strong> and
                        lasts until {lagosDate(eligibility.approval.expiresAt)}.
                      </p>
                      <p style={styles.recordSubId}>Reason: {eligibility.approval.reason}</p>
                      {actionable && eligibility.nextAction === 'EXECUTE_REVERSAL' && (
                        <button
                          type="button"
                          data-testid="load-approval"
                          className="mn-ledger__detail-button"
                          disabled={reversalLoading || confirmReversal || confirmClearDraft}
                          onClick={handleLoadApproval}
                        >
                          Use this approval
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <h3>Money in and out</h3>
              <div
                style={styles.linesTableWrapper}
                role="region"
                aria-label="Money in and out"
                tabIndex={0}
              >
                <table style={styles.table}>
                  <thead>
                    <tr style={styles.thRow}>
                      <th style={styles.th}>Account</th>
                      <th style={styles.th}>Money out</th>
                      <th style={styles.th}>Money in</th>
                    </tr>
                  </thead>
                  <tbody>
                    {postingLines.map((l) => (
                      <tr key={l.key} style={styles.tableRow}>
                        <td style={styles.td}>{l.label}</td>
                        <td style={styles.td}>
                          {l.direction === 'DEBIT'
                            ? formatFinancialAmount(l.amountMinor, l.currency)
                            : '-'}
                        </td>
                        <td style={styles.td}>
                          {l.direction === 'CREDIT'
                            ? formatFinancialAmount(l.amountMinor, l.currency)
                            : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {postingLines.length > 0 && (
                    <tfoot>
                      <tr className="mn-ledger__posted-total">
                        <td>
                          <strong>Total</strong>
                        </td>
                        <td colSpan={2}>
                          {postingBalanced
                            ? `Out ${formatFinancialAmount(
                                debitTotal.toString(),
                                postingCurrency,
                              )} = in ${formatFinancialAmount(
                                creditTotal.toString(),
                                postingCurrency,
                              )}`
                            : `Out ${formatFinancialAmount(
                                debitTotal.toString(),
                                postingCurrency,
                              )} · In ${formatFinancialAmount(
                                creditTotal.toString(),
                                postingCurrency,
                              )}. These should be the same`}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {journal.reversalOfJournalId && (
                <div role="note" style={styles.gapWarning}>
                  This entry is already a reversal, so it cannot be reversed again.
                </div>
              )}
              {actionable &&
                journal.status === 'POSTED' &&
                !journal.reversalOfJournalId &&
                (isPreparer || isController) && (
                  <div style={styles.reversalBlock}>
                    <h3>Reverse this entry</h3>
                    <p style={styles.gapText}>
                      One person asks for the reversal and a finance controller approves it. The
                      first entry stays in the books.
                    </p>
                    {isController && !canVerifyReversal(journal) && (
                      <div role="note" style={styles.gapWarning}>
                        This entry is incomplete, so it cannot be reversed here.
                      </div>
                    )}
                    {reversalReviews[journal.id] && (
                      <div role="status" style={styles.gapWarning}>
                        {reversalReviews[journal.id] === 'executed'
                          ? 'This entry has been reversed.'
                          : 'We could not confirm the last step. Refresh the entry and check it before you try again.'}
                        {reversalReviews[journal.id] !== 'executed' && (
                          <div>
                            <button
                              type="button"
                              disabled={reviewReadLoading}
                              onClick={() => void refreshJournalForReview()}
                            >
                              {reviewReadLoading ? 'Refreshing…' : 'Refresh the entry'}
                            </button>{' '}
                            <button
                              type="button"
                              disabled={reviewReadLoading || !reviewedJournalReads[journal.id]}
                              onClick={() =>
                                setReversalReviews((current) => {
                                  const next = { ...current };
                                  delete next[journal.id];
                                  return next;
                                })
                              }
                            >
                              I have checked it
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div style={styles.inputGroup}>
                      <label htmlFor="ledger-reversal-reason" style={styles.label}>
                        Why should it be reversed?
                      </label>
                      <input
                        id="ledger-reversal-reason"
                        type="text"
                        style={{ ...styles.input, flex: '0 0 40px' }}
                        placeholder="For example: the same payment was recorded twice"
                        value={reversalReason}
                        onChange={(e) => setReversalReason(e.target.value)}
                        disabled={reversalLoading || confirmReversal || confirmClearDraft}
                      />
                    </div>

                    {confirmReversal ? (
                      <div role="group" aria-label="Reverse this record?" style={styles.gapWarning}>
                        <p>
                          {isController
                            ? 'Reverse this entry now?'
                            : 'Send this reversal for approval?'}
                        </p>
                        <p>Reason: {reversalReason.trim()}</p>
                        <button
                          ref={reviewCancelRef}
                          type="button"
                          onClick={() => {
                            returnReviewFocus.current = true;
                            setConfirmReversal(false);
                          }}
                        >
                          Keep editing
                        </button>{' '}
                        <button
                          type="button"
                          disabled={reversalLoading}
                          onClick={() => void handleReverseJournal()}
                        >
                          {isController ? 'Yes, reverse it' : 'Yes, send it'}
                        </button>
                      </div>
                    ) : (
                      <button
                        ref={reviewTriggerRef}
                        type="button"
                        disabled={
                          reversalLoading ||
                          reviewReadLoading ||
                          confirmClearDraft ||
                          Boolean(reversalReviews[journal.id]) ||
                          (isController && !canVerifyReversal(journal))
                        }
                        onClick={() => {
                          if (!reversalReason.trim() || reversalReason.trim().length > 500) {
                            setReversalError('Write a reason first.');
                            return;
                          }
                          if (isController && !reversalApprovalId.trim()) {
                            setReversalError('Enter the number of the approved request.');
                            return;
                          }
                          setReversalError('');
                          setConfirmReversal(true);
                        }}
                        style={styles.reverseBtn}
                      >
                        {reversalLoading
                          ? 'Processing...'
                          : isController
                            ? 'Reverse this entry'
                            : 'Ask for a reversal'}
                      </button>
                    )}
                  </div>
                )}
            </div>
          )}
        </section>
        {/* Accounts */}
        <section
          className="mn-ledger__panel"
          style={styles.leftSection}
          aria-label="Chart of accounts"
        >
          <p className="mn-ledger__eyebrow">ACCOUNTS</p>
          <div className="mn-ledger__section-head" style={styles.sectionHeader}>
            <h2 style={styles.sectionTitle}>All accounts</h2>
            <select
              aria-label="Account currency"
              style={styles.select}
              value={searchCurrency}
              onChange={(e) => setSearchCurrency(e.target.value)}
            >
              <option value="">All currencies</option>
              <option value="NGN">NGN (Naira)</option>
            </select>
          </div>

          <label className="mn-ledger__account-search">
            Find an account
            <input
              type="search"
              value={accountQuery}
              onChange={(event) => {
                setAccountQuery(event.target.value);
                setSelectedAccount(null);
              }}
              placeholder="Account name or code"
            />
          </label>

          {isLoading ? (
            <LoadingState label="Loading accounts..." rows={3} />
          ) : error ? null : accounts.length === 0 ? (
            <EmptyState title="No accounts yet" description="Accounts are created automatically." />
          ) : matchingAccounts.length === 0 ? (
            <EmptyState title="No account found" description="Try another name." />
          ) : (
            <>
              <p className="mn-ledger__count">
                {matchingAccounts.length} of {accounts.length} accounts
              </p>
              <ScrollRegion label="Accounts">
                <table className="mn-ledger__accounts">
                  <thead>
                    <tr>
                      <th scope="col">Account</th>
                      <th scope="col">Type</th>
                      <th scope="col">Balance</th>
                      <th scope="col">Open</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matchingAccounts.map((acc) => (
                      <tr key={acc.id}>
                        <td>
                          <strong>{shortReference(acc.name)}</strong>
                        </td>
                        <td>{ACCOUNT_WORDS[acc.accountType] ?? plainWords(acc.accountType)}</td>
                        <td>
                          {acc.balanceMinor === undefined
                            ? 'Open to see'
                            : formatFinancialAmount(acc.balanceMinor, acc.currency)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="mn-ledger__detail-button"
                            aria-label={`View account ${plainWords(acc.code)}`}
                            onClick={() => setSelectedAccount(acc)}
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
            </>
          )}
        </section>
      </div>
      {selectedAccount && (
        <WorkspaceDrawer
          label="Account details"
          className="mn-ledger__drawer"
          onDismiss={() => setSelectedAccount(null)}
        >
          <header className="mn-ledger__drawer-header">
            <div>
              <p className="mn-ledger__eyebrow">ACCOUNTS</p>
              <h2>Account details</h2>
            </div>
            <button
              type="button"
              className="mn-ledger__detail-button"
              onClick={() => setSelectedAccount(null)}
            >
              Close
            </button>
          </header>
          <div className="mn-ledger__drawer-body">
            <dl>
              <dt>Account</dt>
              <dd>{shortReference(selectedAccount.name)}</dd>
              <dt>Code</dt>
              <dd>{plainWords(selectedAccount.code)}</dd>
              <dt>Type</dt>
              <dd>{ACCOUNT_WORDS[selectedAccount.accountType] ?? 'Not recorded'}</dd>
              <dt>Balance</dt>
              <dd>
                {selectedAccount.balanceMinor === undefined
                  ? 'Not available'
                  : formatFinancialAmount(selectedAccount.balanceMinor, selectedAccount.currency)}
              </dd>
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
    fontFamily: 'system-ui, -apple-system, sans-serif',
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
  sectionHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '16px',
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    paddingBottom: '10px',
  },
  sectionTitle: {
    fontSize: '16px',
    fontWeight: 'bold',
    color: 'var(--mn-action-primary, #0b624a)',
    margin: 0,
  },
  select: {
    height: '34px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '6px',
    padding: '0 10px',
    fontSize: '12px',
    backgroundColor: '#FFFFFF',
  },
  accountsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 220px), 1fr))',
    gap: '16px',
  },
  accountCard: {
    backgroundColor: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: '6px',
    padding: '14px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
  },
  accountHeader: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'flex-start',
    gap: '4px',
    marginBottom: '8px',
    overflowWrap: 'anywhere' as const,
  },
  accountName: {
    fontSize: '13px',
    fontWeight: 'bold',
    color: 'var(--mn-text-primary, #132b25)',
  },
  accountCode: {
    fontSize: '11px',
    color: 'var(--mn-text-secondary, #52655f)',
    fontFamily: 'monospace',
  },
  accountMeta: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '11px',
    color: 'var(--mn-text-secondary, #52655f)',
    marginBottom: '10px',
  },
  metaLabel: {
    display: 'block',
  },
  accountBalance: {
    fontSize: '16px',
    fontWeight: 'bold',
    color: 'var(--mn-action-primary, #0b624a)',
    textAlign: 'right' as const,
  },
  accountBalanceUnavailable: {
    fontSize: '12px',
    color: 'var(--mn-text-secondary, #52655f)',
    lineHeight: 1.4,
  },
  rightSection: {
    flex: '1 1 340px',
    minWidth: 0,
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '8px',
    padding: '20px',
  },
  searchForm: {
    marginBottom: '20px',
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
  searchRow: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    gap: '10px',
  },
  input: {
    flex: '1 1 150px',
    minWidth: 0,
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
    padding: '10px 16px',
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
  successBox: {
    backgroundColor: 'var(--mn-status-success-bg, #e4f4ec)',
    color: 'var(--mn-status-success, #146348)',
    fontSize: '13px',
    fontWeight: '500',
    padding: '12px',
    borderRadius: '6px',
    marginBottom: '20px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'var(--mn-status-success, #146348)',
  },
  journalCard: {
    backgroundColor: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: '8px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    padding: '16px',
  },
  journalTitle: {
    fontSize: '14px',
    fontWeight: 'bold',
    color: 'var(--mn-text-primary, #132b25)',
    margin: '0 0 12px 0',
    borderBottom: '1px dashed #CBD5E1',
    paddingBottom: '6px',
  },
  journalMetaGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
    gap: '8px',
    marginBottom: '16px',
  },
  metaItem: {
    fontSize: '11px',
    color: 'var(--mn-text-secondary, #52655f)',
    margin: 0,
    wordBreak: 'break-all' as const,
  },
  postedStatus: {
    color: 'var(--mn-status-success, #146348)',
    fontWeight: 'bold',
    backgroundColor: 'var(--mn-status-success-bg, #e4f4ec)',
    padding: '2px 6px',
    borderRadius: '4px',
  },
  reversedStatus: {
    color: 'var(--mn-status-danger, #b3261e)',
    fontWeight: 'bold',
    backgroundColor: 'var(--mn-status-danger-bg, #fdebe9)',
    padding: '2px 6px',
    borderRadius: '4px',
  },
  linesTitle: {
    fontSize: '12px',
    fontWeight: 'bold',
    color: 'var(--mn-text-primary, #132b25)',
    margin: '0 0 10px 0',
  },
  linesTableWrapper: {
    overflowX: 'auto' as const,
    marginBottom: '20px',
    backgroundColor: '#FFFFFF',
    borderRadius: '6px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    padding: '8px',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse' as const,
    fontSize: '11px',
  },
  thRow: {
    borderBottom: '1px solid #CBD5E1',
  },
  th: {
    textAlign: 'left' as const,
    padding: '6px',
    color: 'var(--mn-text-secondary, #52655f)',
    fontWeight: '600',
  },
  tableRow: {
    borderBottom: '1px solid var(--mn-surface-sunken, #eef3f0)',
  },
  td: {
    padding: '8px 6px',
    color: 'var(--mn-text-primary, #132b25)',
  },
  reversalBlock: {
    marginTop: '16px',
    paddingTop: '16px',
    borderTop: '1px dashed #CBD5E1',
  },
  reversalTitle: {
    fontSize: '12px',
    fontWeight: 'bold',
    color: 'var(--mn-status-danger, #b3261e)',
    margin: '0 0 12px 0',
  },
  reverseBtn: {
    backgroundColor: 'var(--mn-status-danger, #b3261e)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: '6px',
    padding: '10px 16px',
    fontSize: '12px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  loadingText: {
    fontSize: '12px',
    color: 'var(--mn-text-secondary, #52655f)',
    textAlign: 'center' as const,
  },
  emptyText: {
    fontSize: '12px',
    color: 'var(--mn-text-muted, #5b6b66)',
    textAlign: 'center' as const,
  },
  recordSearchPanel: {
    padding: '20px',
    marginBottom: '24px',
  },
  recordSearchForm: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
    gap: '12px',
    alignItems: 'end',
    marginBottom: '16px',
  },
  recordResults: {
    marginTop: '12px',
  },
  recordResultsMeta: {
    fontSize: '12px',
    color: 'var(--mn-text-secondary, #52655f)',
    margin: '0 0 10px 0',
  },
  recordSubId: {
    fontSize: '11px',
    color: 'var(--mn-text-muted, #5b6b66)',
    marginTop: '2px',
  },
  recordBadge: {
    display: 'inline-block',
    fontSize: '10px',
    letterSpacing: '0.04em',
    border: '1px solid var(--mn-border-subtle, #cfdad6)',
    borderRadius: '999px',
    padding: '1px 6px',
    marginLeft: '6px',
    color: 'var(--mn-text-secondary, #52655f)',
  },
  linkUnavailable: {
    fontSize: '12px',
    color: 'var(--mn-text-muted, #5b6b66)',
    maxWidth: '420px',
  },
  sourceLinkRow: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '10px 12px',
    marginBottom: '12px',
    backgroundColor: 'var(--mn-surface-raised, #f5f8f7)',
    border: '1px solid var(--mn-border-subtle, #cfdad6)',
    borderRadius: '6px',
    fontSize: '13px',
  },
  eligibilityBox: {
    border: '1px solid var(--mn-border-strong, #a9bab5)',
    borderLeft: '4px solid var(--mn-action-primary, #0b624a)',
    borderRadius: '6px',
    padding: '12px 16px',
    margin: '12px 0',
    backgroundColor: 'var(--mn-surface, #ffffff)',
  },
  eligibilityHead: {
    fontSize: '13px',
    margin: '0 0 6px 0',
  },
  blockerList: {
    margin: '6px 0 10px 18px',
    padding: 0,
    fontSize: '12px',
    lineHeight: 1.5,
  },
  approvalBox: {
    border: '1px dashed var(--mn-border-strong, #a9bab5)',
    borderRadius: '6px',
    padding: '10px 12px',
    marginBottom: '10px',
    fontSize: '12px',
  },
};
