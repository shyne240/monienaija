import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { theme } from '../../theme';
import { ApiClient, ApiError } from '../../services/api-client';
import { SecureStorage } from '../../services/secure-storage';
import { useAuthStore } from '../../store/auth-store';
import { Button } from '../../components/Button';

// Decorative crops from the owner-approved v8 recovery references.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const recoveryClock = require('../../../assets/arena20/recovery-clock.png');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const recoveryLock = require('../../../assets/arena20/recovery-lock.png');

interface Recipient {
  ownerType: 'CUSTOMER' | 'AGENT';
  ownerId: string;
  walletId: string;
  receivingNumber: string;
  display: string;
  status: string;
}
interface SavedBeneficiary {
  id: string;
  nickname: string;
  receivingNumber: string | null;
  isActive: boolean;
  beneficiaryType?: string;
  saved?: boolean;
  recipientType?: 'CUSTOMER' | 'AGENT' | null;
  recipientId?: string | null;
}
interface RecentRecipient {
  receivingNumber: string;
  display: string;
}
interface Quote {
  quoteId: string;
  sourceWalletId: string;
  destinationWalletId: string;
  recipientType: 'CUSTOMER' | 'AGENT';
  recipientId: string;
  amountMinor: string;
  feeMinor: string;
  vatMinor: string;
  totalDebitMinor: string;
  currency: string;
  expiresAt: string;
  status: string;
}
interface Receipt {
  id: string;
  status: string;
  paymentReference: string | null;
  completedAt: string | null;
}
interface Pending {
  ownerId: string;
  quote: Quote;
  recipient: Recipient;
  key: string;
  /** ARENA 17: server-confirmed terminal rejection persisted before cleanup attempts. */
  definitiveRejection?: 'INSUFFICIENT_FUNDS';
}
/** ARENA 17: authoritative result of the original owner-scoped confirmation key. */
interface ConfirmationOutcome {
  state: 'NOT_FOUND' | 'KEY_CONFLICT' | 'FAILED' | 'COMPLETED' | 'IN_PROGRESS';
  failureCode?: string | null;
  failureStatusCode?: number | null;
  receipt?: Receipt;
}
interface QuoteStatus extends Quote {
  sessionMatches: boolean;
  receipt: Receipt | null;
  confirmationOutcome?: ConfirmationOutcome;
}

// Decimal string conversion avoids floating point and unsafe integer rounding.
function minor(value: string): string | null {
  const match = /^(\d{1,15})(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return null;
  const result = `${match[1]}${(match[2] ?? '').padEnd(2, '0')}`.replace(/^0+/, '') || '0';
  return result === '0' ? null : result;
}
function money(value: string): string {
  const v = value.padStart(3, '0');
  const groupedWhole = v.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `₦${groupedWhole}.${v.slice(-2)}`;
}
/** Board-approved masking: first four and last four only, never the full number. */
function maskNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8) return value;
  return `${digits.slice(0, 4)}****${digits.slice(-4)}`;
}
function validPending(value: unknown, ownerId: string): value is Pending {
  if (!value || typeof value !== 'object') return false;
  const p = value as Pending;
  return (
    p.ownerId === ownerId &&
    typeof p.key === 'string' &&
    !!p.quote &&
    typeof p.quote.quoteId === 'string' &&
    typeof p.quote.amountMinor === 'string' &&
    typeof p.quote.totalDebitMinor === 'string' &&
    typeof p.quote.feeMinor === 'string' &&
    typeof p.quote.vatMinor === 'string' &&
    !!p.recipient &&
    typeof p.recipient.display === 'string' &&
    typeof p.recipient.receivingNumber === 'string' &&
    (p.recipient.ownerType === 'CUSTOMER' || p.recipient.ownerType === 'AGENT') &&
    (p.definitiveRejection === undefined || p.definitiveRejection === 'INSUFFICIENT_FUNDS')
  );
}

const INSUFFICIENT_FUNDS_MESSAGE =
  'Insufficient funds. Add money to your wallet or lower the amount, then request a new quote.';
const REJECTED_QUOTE_NOTICE =
  'This quote was rejected for insufficient funds and cannot be retried. Check its status before starting another transfer.';

function isDefinitivelyRejected(pending: Pending | null | undefined): boolean {
  return pending?.definitiveRejection === 'INSUFFICIENT_FUNDS';
}

function isDefinitiveInsufficientFundsOutcome(outcome?: ConfirmationOutcome): boolean {
  return (
    outcome?.state === 'FAILED' &&
    outcome.failureCode === 'INSUFFICIENT_FUNDS' &&
    outcome.failureStatusCode === 422
  );
}

function isDefinitiveInsufficientFunds(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 422 &&
    (error.responseError === 'INSUFFICIENT_FUNDS' || error.code === 'INSUFFICIENT_FUNDS')
  );
}

function currentCustomerSessionId(): string | null {
  const sessionId = useAuthStore.getState().session?.sessionId;
  return typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : null;
}

/** One outstanding confirmation per owner. No PIN is persisted or put in navigation state. */
export const QuotedSendMoneyScreen: React.FC = () => {
  const ownerId = useAuthStore((s) => s.customerId);
  const sessionId = useAuthStore((s) => s.session?.sessionId ?? null);
  // Discard all in-memory recipient, receipt and PIN state when the owner or session changes:
  // a NOT_FOUND retry authorization must die with the session that earned it (ARENA 17).
  return (
    <QuotedSendMoneyForOwner
      key={`${ownerId ?? 'missing'}:${sessionId ?? 'missing'}`}
      ownerId={ownerId}
    />
  );
};

const QuotedSendMoneyForOwner: React.FC<{
  ownerId: string | null | undefined;
}> = ({ ownerId }) => {
  const navigation = useNavigation<any>();
  const { width, height } = useWindowDimensions();
  const compactRecovery = width <= 340 && height <= 640;
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  // Only a confirmed 422 insufficient-funds outcome can populate this terminal view.
  const [terminalRejection, setTerminalRejection] = useState<Pending | null>(null);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [amount, setAmount] = useState('');
  const [pin, setPin] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [canRetry, setCanRetry] = useState(true);
  const [recoverySessionChanged, setRecoverySessionChanged] = useState(false);
  const [recoveryPinStep, setRecoveryPinStep] = useState(false);
  useLayoutEffect(() => {
    // v8: p67-p69/p73 entry 'To MonieNaija'; p14/p43/p45 review (incl.
    // expired quote) 'Review transfer'; p18 PIN 'Transaction PIN';
    // p44/p46/p47 uncertain/session/insufficient 'Transfer status'.
    navigation.setOptions?.({
      title:
        terminalRejection || (pending && !canRetry)
          ? 'Transfer status'
          : pending && canRetry
            ? recoveryPinStep
              ? 'Transaction PIN'
              : 'Review transfer'
            : quote
              ? 'Review transfer'
              : 'To MonieNaija',
    });
  }, [navigation, terminalRejection, pending, canRetry, recoveryPinStep, quote]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // ARENA 20 — N18 (v8 p43): an expired quote is never silently confirmable. The state flips
  // when the quote's own server-issued `expiresAt` has passed (checked at render and again at
  // confirm time), and the review area switches to the refresh/cancel actions instead of PIN entry.
  const [quoteExpired, setQuoteExpired] = useState(false);
  const inFlight = useRef(false);
  // ARENA 17: a NOT_FOUND read authorizes a retry only for the exact session that performed it.
  const retryAuthorizedSessionId = useRef<string | null>(null);
  const [walletId, setWalletId] = useState('');
  const [beneficiaries, setBeneficiaries] = useState<SavedBeneficiary[]>([]);
  const [recent, setRecent] = useState<RecentRecipient[]>([]);
  const [savedReadFailed, setSavedReadFailed] = useState(false);
  const [recentReadFailed, setRecentReadFailed] = useState(false);
  const [selectedSaved, setSelectedSaved] = useState<SavedBeneficiary | null>(null);
  const [search, setSearch] = useState('');
  /**
   * ARENA 20 F01 — automatic lookup replaces the manual "Verify recipient" button.
   * Distinct states: idle (incomplete input), checking, verified, noMatch (definitive 404),
   * unavailable (transport/server trouble — never a no-match). Progression stays closed until
   * the customer explicitly selects the matched holder (F02).
   */
  const [lookup, setLookup] = useState<
    'idle' | 'checking' | 'verified' | 'noMatch' | 'unavailable'
  >('idle');
  const [selected, setSelected] = useState(false);
  // Monotonic token + issued key: responses bound to a different identifier (or an older
  // request for the same one) are discarded — stale/out-of-order results never render.
  const [lookupRetry, setLookupRetry] = useState(0);
  const lookupSeq = useRef(0);
  const lookupKey = useRef<string | null>(null);
  const storageKey = `p2p.confirm.${ownerId ?? 'missing'}`;
  const base = '/customers/me';
  const quoteExpiredEffective =
    quoteExpired || (quote !== null && new Date(quote.expiresAt).getTime() <= Date.now());
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (!ownerId) throw new Error('Missing signed-in owner');
        const raw = await SecureStorage.getDurable(storageKey);
        if (raw) {
          const value: unknown = JSON.parse(raw);
          if (!validPending(value, ownerId)) throw new Error('Recovery state is unreadable');
          if (alive) {
            // A restored record may belong to a previous login. Require a fresh status
            // check before offering a PIN retry, even when this owner is signed in again.
            // A recorded definitive rejection stays blocked regardless of a later ACTIVE status.
            setCanRetry(false);
            setPending(value);
            setQuote(value.quote);
            setRecipient(value.recipient);
            if (isDefinitivelyRejected(value)) setError(REJECTED_QUOTE_NOTICE);
          }
        }
        try {
          const wallets =
            await ApiClient.get<Array<{ id: string; currency: string; status: string }>>(
              '/customers/me/wallets',
            );
          if (alive)
            setWalletId(
              wallets.find((w) => w.currency === 'NGN' && w.status === 'ACTIVE')?.id ?? '',
            );
        } catch {
          /* Recovery remains accessible even if wallet listing is unavailable. */
        }
        try {
          const list = await ApiClient.get<{ items: SavedBeneficiary[] }>(
            '/customers/me/beneficiaries?limit=100',
          );
          if (alive) {
            setBeneficiaries(list.items ?? []);
            setSavedReadFailed(false);
          }
        } catch {
          if (alive) setSavedReadFailed(true); // Do not present a failed read as an empty list.
        }
        try {
          // Recent recipients: sent wallet transfers from the customer's own history.
          const history = await ApiClient.get<{
            items: Array<{
              type: string;
              direction: string;
              counterparty?: {
                displayName?: string | null;
                receivingNumber?: string | null;
              } | null;
            }>;
          }>('/customers/me/transactions?page=1&limit=20');
          const seen = new Set<string>();
          const recents: RecentRecipient[] = [];
          for (const item of history.items ?? []) {
            if (item.type !== 'WALLET_TRANSFER' || item.direction !== 'SENT') continue;
            const number = item.counterparty?.receivingNumber;
            if (!number || seen.has(number)) continue;
            seen.add(number);
            recents.push({
              receivingNumber: number,
              display: item.counterparty?.displayName || 'MonieNaija recipient',
            });
          }
          if (alive) {
            setRecent(recents);
            setRecentReadFailed(false);
          }
        } catch {
          if (alive) setRecentReadFailed(true); // Direct lookup remains available.
        }
      } catch {
        if (alive)
          setStorageError(
            'Recovery storage is unavailable. Do not start another transfer; check history or contact support.',
          );
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ownerId, storageKey]);

  useEffect(() => {
    // Recovery and receipt states own the screen; the entry field is not rendered there.
    if (pending || receipt || storageError) return;
    const candidate = identifier.trim();
    // F01 — nothing is queried until a complete 10-digit MonieNaija account number exists.
    if (!/^\d{10}$/.test(candidate)) {
      // Only a stale LOOKUP error may be discarded here. Status-lifecycle messages
      // (expired quote, insufficient funds, unknown confirmation outcome) must survive
      // until the customer acts on them — a reopened recovery screen has no lookup to
      // clear, and wiping those messages would silently swallow the server's verdict.
      const hadLookup = lookupKey.current !== null;
      lookupSeq.current += 1;
      lookupKey.current = null;
      setLookup('idle');
      setSelected(false);
      setRecipient(null);
      setQuote(null);
      if (hadLookup) setError('');
      return;
    }
    // Duplicate suppression: the same identifier (+ saved binding) never issues a second
    // concurrent lookup; a changed identifier or saved selection supersedes the old request
    // without waiting for its response.
    const savedTag = selectedSaved?.recipientId ? `:${selectedSaved.recipientId}` : '';
    const issuedKey = `${candidate}${savedTag}`;
    if (lookupKey.current === issuedKey) return;
    const seq = ++lookupSeq.current;
    lookupKey.current = issuedKey;
    setLookup('checking');
    setSelected(false);
    setRecipient(null);
    setQuote(null);
    setError('');
    (async () => {
      try {
        const r = await ApiClient.get<Recipient>(
          `${base}/transfer-recipient?identifier=${encodeURIComponent(candidate)}&currency=NGN`,
        );
        if (seq !== lookupSeq.current) return; // stale / out-of-order response
        if (r.status !== 'ACTIVE' || !r.walletId || !r.ownerId)
          throw new Error('Recipient unavailable');
        // Recipient binding: the resolved holder must be the exact number entered,
        // never a different account substituted by a stale/aliased response.
        if (r.receivingNumber.replace(/\D/g, '') !== candidate)
          throw new Error('Recipient number mismatch');
        if (
          selectedSaved?.recipientId &&
          (selectedSaved.recipientId !== r.ownerId || selectedSaved.recipientType !== r.ownerType)
        )
          throw new Error('Saved recipient identity changed');
        setRecipient(r);
        setLookup('verified');
      } catch (err) {
        if (seq !== lookupSeq.current) return; // stale / out-of-order failure
        const status = (err as { status?: number } | null)?.status;
        if (status === 404) {
          // F03 — definitive no-match from the resolver: not a MonieNaija account.
          setLookup('noMatch');
          setError('Not a MonieNaija account');
        } else {
          // F07-class: could not check — never presented as a no-match.
          setLookup('unavailable');
          setError('We couldn’t check this account. Please try again before continuing.');
        }
      }
    })();
    // selectedSaved is in the dependency list so clearing it re-verifies the same number.
  }, [identifier, selectedSaved, pending, receipt, storageError, lookupRetry]);
  const saveRecipient = async () => {
    if (inFlight.current || pending || !recipient) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await ApiClient.post<SavedBeneficiary>('/customers/me/beneficiaries', {
        beneficiaryIdentifier: recipient.receivingNumber,
        nickname: recipient.display,
      });
      setBeneficiaries((items) => [...items.filter((item) => item.id !== saved.id), saved]);
    } catch {
      setError('Could not save this recipient. You can still send using their number.');
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const getQuote = async () => {
    if (inFlight.current || pending || !recipient) return;
    const amountMinor = minor(amount);
    if (!amountMinor) {
      setError('Enter an amount greater than zero, with at most two decimal places.');
      return;
    }
    if (!walletId) {
      setError('No active NGN wallet is available.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const q = await ApiClient.post<Quote>(
        `${base}/transfer-quotes`,
        {
          sourceWalletId: walletId,
          destinationWalletId: recipient.walletId,
          ...(selectedSaved?.recipientType && selectedSaved.recipientId
            ? { beneficiaryId: selectedSaved.id }
            : {}),
          amountMinor,
          currency: 'NGN',
        },
        {
          idempotencyKey: `quote-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        },
      );
      const minorString = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v);
      if (
        q.sourceWalletId !== walletId ||
        q.destinationWalletId !== recipient.walletId ||
        q.recipientId !== recipient.ownerId ||
        q.recipientType !== recipient.ownerType ||
        q.amountMinor !== amountMinor ||
        q.currency !== 'NGN' ||
        q.status !== 'ACTIVE' ||
        !minorString(q.feeMinor) ||
        !minorString(q.vatMinor) ||
        !minorString(q.totalDebitMinor) ||
        BigInt(q.amountMinor) + BigInt(q.feeMinor) + BigInt(q.vatMinor) !==
          BigInt(q.totalDebitMinor) ||
        !Number.isFinite(new Date(q.expiresAt).getTime())
      )
        throw new Error('Quote binding mismatch');
      setQuote(q);
      setQuoteExpired(false);
    } catch {
      setError('Could not prepare a transfer quote. Verify the recipient and try again.');
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const finish = async (record: Pending, r: Receipt) => {
    if (r.status !== 'COMPLETED') throw new Error('Transfer not completed');
    retryAuthorizedSessionId.current = null;
    setReceipt(r);
    try {
      await SecureStorage.removeDurable(storageKey);
      setPending(null);
    } catch {
      setError(
        'Receipt is available, but recovery storage could not be cleared. Check history before sending again.',
      );
    }
  };
  /**
   * ARENA 17 — a definitive 422 INSUFFICIENT_FUNDS rejection is terminal for this quote.
   * Persist the marker BEFORE attempting deletion so a cleanup failure can never restore a
   * retryable quote; if both writes fail, the in-session block plus the server's keyed
   * outcome (read on the next status check, including after restart) keep it non-retryable.
   */
  const recordInsufficientFundsRejection = async (record: Pending) => {
    retryAuthorizedSessionId.current = null;
    const rejectedRecord: Pending = {
      ...record,
      definitiveRejection: 'INSUFFICIENT_FUNDS',
    };
    setPending(rejectedRecord);
    setQuote(rejectedRecord.quote);
    setRecipient(rejectedRecord.recipient);
    setCanRetry(false);
    setPin('');

    let rejectionSaved = false;
    try {
      await SecureStorage.setDurable(storageKey, JSON.stringify(rejectedRecord));
      rejectionSaved = true;
    } catch {
      // Still try removal: deletion is the other safe way to prevent restoring this quote.
    }

    try {
      await SecureStorage.removeDurable(storageKey);
      setPending(null);
      setQuote(null);
      setTerminalRejection(rejectedRecord);
      setCanRetry(false);
      setError('');
    } catch {
      if (!rejectionSaved) {
        try {
          // Retry once in case the first write failed transiently with the delete.
          await SecureStorage.setDurable(storageKey, JSON.stringify(rejectedRecord));
          rejectionSaved = true;
        } catch {
          // The in-memory/server-confirmed block still prevents a retry for this session.
        }
      }
      setError(
        rejectionSaved
          ? `${INSUFFICIENT_FUNDS_MESSAGE} This quote cannot be retried; recovery storage could not be cleared. Check its status before starting another transfer.`
          : `${INSUFFICIENT_FUNDS_MESSAGE} This quote is blocked for this session, but its rejection could not be saved or cleared. Keep the app open and contact support before closing it.`,
      );
    }
  };
  const confirm = async () => {
    if (
      inFlight.current ||
      !quote ||
      !recipient ||
      !ownerId ||
      !canRetry ||
      isDefinitivelyRejected(pending)
    )
      return;
    // N18: refuse to confirm expired pricing before anything is persisted or posted.
    if (quote && new Date(quote.expiresAt).getTime() <= Date.now()) {
      setQuoteExpired(true);
      setPin('');
      return;
    }
    if (
      pending &&
      (!retryAuthorizedSessionId.current ||
        retryAuthorizedSessionId.current !== currentCustomerSessionId())
    ) {
      retryAuthorizedSessionId.current = null;
      setCanRetry(false);
      setRecoverySessionChanged(true);
      setPin('');
      setError(
        'Your session changed after status was checked. Check status again before retrying this confirmation.',
      );
      return;
    }
    if (!/^\d{4,12}$/.test(pin)) {
      setError('Enter your 4–12 digit transaction PIN.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    const secret = pin;
    setPin('');
    const record: Pending = pending ?? {
      ownerId,
      quote,
      recipient,
      key: `confirm:${quote.quoteId}`,
    };
    let posted = false;
    try {
      if (!pending) {
        await SecureStorage.setDurable(storageKey, JSON.stringify(record));
        setPending(record);
      }
      setCanRetry(false);
      retryAuthorizedSessionId.current = null;
      posted = true;
      const result = await ApiClient.post<Receipt>(
        `${base}/transfer-quotes/${encodeURIComponent(record.quote.quoteId)}/confirm`,
        { pin: secret },
        { idempotencyKey: record.key, preserveSessionOn401: true },
      );
      await finish(record, result);
    } catch (err) {
      if (isDefinitiveInsufficientFunds(err)) {
        await recordInsufficientFundsRejection(record);
      } else if (posted) {
        setCanRetry(false);
        setPin('');
        setError(
          'The outcome may be unknown. Check transfer status first; retry this exact confirmation only if the server confirms no result is recorded. Do not start a new transfer.',
        );
      } else {
        setCanRetry(true);
        setError(
          'Recovery storage could not be saved, so the confirmation was not sent. Try again.',
        );
      }
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const check = async () => {
    if (inFlight.current || !pending) return;
    const sessionIdAtCheck = currentCustomerSessionId();
    setRecoverySessionChanged(false);
    setRecoveryPinStep(false);
    retryAuthorizedSessionId.current = null;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setCanRetry(false);
    setPin('');
    try {
      // ARENA 17: reconcile the ORIGINAL owner-scoped idempotency key on every status read.
      const status = await ApiClient.get<QuoteStatus>(
        `${base}/transfer-quotes/${encodeURIComponent(pending.quote.quoteId)}`,
        { idempotencyKey: pending.key },
      );
      const outcome = status.confirmationOutcome;
      if (status.status === 'USED' && status.receipt) {
        await finish(pending, status.receipt);
        return;
      }
      if (outcome?.state === 'COMPLETED' && outcome.receipt) {
        await finish(pending, outcome.receipt);
        return;
      }

      if (status.status === 'ACTIVE') {
        if (isDefinitivelyRejected(pending)) {
          // A persisted local rejection remains terminal even if a status response is inconsistent.
          try {
            await SecureStorage.removeDurable(storageKey);
          } catch {
            setError(
              'This quote was rejected for insufficient funds and cannot be retried. Recovery storage could not be cleared; check status again before starting another transfer.',
            );
            return;
          }
          setPending(null);
          setQuote(null);
          setTerminalRejection(pending);
          setCanRetry(false);
          setError('');
          return;
        }

        if (isDefinitiveInsufficientFundsOutcome(outcome)) {
          await recordInsufficientFundsRejection(pending);
          return;
        }
        if (outcome?.state === 'FAILED') {
          setError(
            'The server has recorded a failed confirmation for this key. It cannot be retried; check history or contact support before starting a new transfer.',
          );
          return;
        }
        if (outcome?.state === 'NOT_FOUND') {
          const sessionStillMatches =
            status.sessionMatches &&
            sessionIdAtCheck !== null &&
            currentCustomerSessionId() === sessionIdAtCheck;
          if (sessionStillMatches) {
            retryAuthorizedSessionId.current = sessionIdAtCheck;
            setCanRetry(true);
            setError('');
          } else if (!status.sessionMatches) {
            setRecoverySessionChanged(true);
            setError(
              'This quote belongs to an earlier session. Confirmation cannot move to a new session.',
            );
          } else {
            setRecoverySessionChanged(true);
            setError(
              'Your session changed while checking status. PIN retry remains locked; check status again in the current session.',
            );
          }
          return;
        }

        // ACTIVE alone (or FAILED/KEY_CONFLICT/IN_PROGRESS without a usable result) cannot
        // distinguish a previously rejected key from an unknown outcome. Fail closed unless
        // the server explicitly reports that this exact key has no result.
        setError(
          'The confirmation outcome could not be verified for this key. PIN retry remains locked; check status again and do not start a new transfer.',
        );
      } else if (status.status === 'EXPIRED' && !status.receipt) {
        // Server observed expiry with the quote locked, so this quote can no longer post.
        try {
          await SecureStorage.removeDurable(storageKey);
        } catch {
          setError(
            'Could not clear recovery storage. Check status again before starting another transfer.',
          );
          return;
        }
        setPending(null);
        setQuote(null);
        setPin('');
        setCanRetry(true);
        setError('This quote expired without a completed transfer. Request a new quote.');
      } else
        setError(
          'This quote is no longer active. Check transaction history and contact support before trying again.',
        );
    } catch {
      setCanRetry(false);
      setPin('');
      setError(
        'Status is unavailable for this session. PIN retry remains locked until the server resolves this key; check history or contact support.',
      );
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const reset = () => {
    if (pending) return;
    setReceipt(null);
    setCanRetry(true);
    setQuote(null);
    setQuoteExpired(false);
    setRecipient(null);
    setIdentifier('');
    setAmount('');
    setPin('');
    setError('');
    setLookup('idle');
    setSelected(false);
    lookupKey.current = null;
  };
  if (terminalRejection) {
    const { quote: rejectedQuote, recipient: rejectedRecipient } = terminalRejection;
    return (
      <ScrollView
        key="terminal-rejection"
        contentContainerStyle={styles.recoveryContent}
        testID="rejected-confirmation"
      >
        <View style={styles.rejectionHero}>
          <View style={styles.rejectionIcon}>
            <Feather name="x" size={28} color="#fa751d" />
          </View>
          <Text style={styles.recoveryHeroTitle}>Transfer not completed</Text>
          <Text style={styles.recoveryDescription}>
            Your available balance was too low for this payment.
          </Text>
        </View>
        <View style={styles.recipientCard}>
          <View style={styles.initialAvatar}>
            <Text style={styles.initialText}>
              {rejectedRecipient.display
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toUpperCase()}
            </Text>
          </View>
          <View style={styles.recipientCopy}>
            <Text style={styles.recipientText}>{rejectedRecipient.display}</Text>
            <Text style={styles.recipientNumber}>
              {rejectedRecipient.ownerType === 'CUSTOMER' ? 'MonieNaija' : 'Agent'} · ••••{' '}
              {rejectedRecipient.receivingNumber.slice(-4)}
            </Text>
          </View>
        </View>
        <View style={styles.rejectionBreakdown}>
          <View style={[styles.reviewRow, styles.rejectionRow]}>
            <Text style={styles.reviewLabel}>Attempted amount</Text>
            <Text style={styles.reviewTotalValue}>{money(rejectedQuote.amountMinor)}</Text>
          </View>
          <View style={[styles.reviewRow, styles.rejectionRow]}>
            <Text style={styles.reviewLabel}>Fee</Text>
            <Text style={styles.reviewTotalValue}>₦0.00</Text>
          </View>
          <View style={[styles.reviewRow, styles.rejectionRow]}>
            <Text style={styles.reviewLabel}>VAT</Text>
            <Text style={styles.reviewTotalValue}>₦0.00</Text>
          </View>
          <View style={[styles.reviewRow, styles.rejectionTotal]}>
            <Text style={styles.reviewTotalLabel}>Nothing debited</Text>
            <Text style={styles.reviewTotalValue}>₦0.00</Text>
          </View>
        </View>
        <Text style={styles.recoveryDescription}>Nothing was debited from your wallet.</Text>
        <View style={styles.recoveryActions}>
          <Button label="Back to Home" onPress={() => navigation.navigate('Home')} />
          <Button
            label="Get help"
            variant="outline"
            onPress={() => navigation.navigate('Support')}
          />
        </View>
      </ScrollView>
    );
  }

  // Recovery is rendered independently from entry. This does not authorise a retry: the
  // original key, explicit NOT_FOUND and current-session checks in check/confirm still gate it.
  if (
    pending &&
    recipient &&
    quote &&
    !receipt &&
    !storageError &&
    !isDefinitivelyRejected(pending) &&
    !quoteExpiredEffective
  ) {
    if (canRetry && recoveryPinStep) {
      return (
        <ScrollView
          key="recovery-pin"
          contentContainerStyle={styles.recoveryContent}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.recoveryHeading}>Authorise this transfer</Text>
          <Text style={styles.muted}>
            Enter your transaction PIN to retry the same confirmation.
          </Text>
          <Text style={styles.fieldLabel}>Transaction PIN</Text>
          <TextInput
            testID="send-pin"
            accessibilityLabel="Transaction PIN"
            style={styles.input}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={12}
            value={pin}
            onChangeText={setPin}
          />
          {!!error && (
            <Text style={styles.error} testID="send-error" accessibilityRole="alert">
              {error}
            </Text>
          )}
          <View style={styles.recoveryActions}>
            <Button
              label="Retry same confirmation"
              onPress={confirm}
              disabled={!canRetry}
              loading={busy}
            />
            <Button
              label="Back to review"
              variant="outline"
              onPress={() => {
                setPin('');
                setRecoveryPinStep(false);
              }}
              disabled={busy}
            />
          </View>
        </ScrollView>
      );
    }
    const pinnedRecovery = compactRecovery && !canRetry;
    return (
      <View style={styles.recoveryScreen}>
        <ScrollView
          key={
            canRetry
              ? 'recovery-review'
              : recoverySessionChanged
                ? 'recovery-session'
                : 'recovery-locked'
          }
          contentContainerStyle={[
            styles.recoveryContent,
            canRetry && styles.recoveryReviewContent,
            compactRecovery && styles.compactRecoveryContent,
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {canRetry ? (
            <>
              <Text
                style={[styles.recoveryHeading, compactRecovery && styles.compactReviewHeading]}
              >
                Resume your transfer
              </Text>
              <Text style={styles.muted}>You can securely continue this same payment.</Text>
            </>
          ) : null}
          {!recoverySessionChanged && (
            <View
              style={[styles.recipientCard, compactRecovery && styles.compactRecipientCard]}
              testID="recipient-name"
            >
              <View style={[styles.initialAvatar, compactRecovery && styles.compactInitialAvatar]}>
                <Text style={styles.initialText}>
                  {recipient.display
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part[0])
                    .join('')
                    .toUpperCase()}
                </Text>
              </View>
              <View style={styles.recipientCopy}>
                <Text style={styles.recipientText}>{recipient.display}</Text>
                <Text style={styles.recipientNumber}>{maskNumber(recipient.receivingNumber)}</Text>
              </View>
            </View>
          )}
          {!canRetry ? (
            <>
              <Image
                source={recoverySessionChanged ? recoveryLock : recoveryClock}
                style={[styles.recoveryArt, compactRecovery && styles.compactRecoveryArt]}
                resizeMode="contain"
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
              <Text
                style={[styles.recoveryHeroTitle, compactRecovery && styles.compactRecoveryTitle]}
              >
                {recoverySessionChanged
                  ? 'Check your original payment'
                  : 'We’re checking your transfer'}
              </Text>
              <Text style={styles.recoveryDescription}>
                {recoverySessionChanged
                  ? 'Your sign-in session has changed. Confirmation is locked until the payment is reconciled.'
                  : 'We haven’t confirmed the outcome yet.'}
              </Text>
              {recoverySessionChanged && (
                <View
                  style={[styles.recipientCard, compactRecovery && styles.compactRecipientCard]}
                  testID="recipient-name"
                >
                  <View
                    style={[styles.initialAvatar, compactRecovery && styles.compactInitialAvatar]}
                  >
                    <Text style={styles.initialText}>
                      {recipient.display
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part[0])
                        .join('')
                        .toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.recipientCopy}>
                    <Text style={styles.recipientText}>{recipient.display}</Text>
                    <Text style={styles.recipientNumber}>
                      {maskNumber(recipient.receivingNumber)}
                    </Text>
                  </View>
                </View>
              )}
              <View
                style={[styles.recoveryWarning, compactRecovery && styles.compactRecoveryWarning]}
              >
                <Text style={styles.recoveryWarningTitle}>Don’t send again</Text>
                <Text
                  testID="pending-notice"
                  style={[styles.muted, compactRecovery && styles.compactWarningText]}
                >
                  A transfer needs recovery. Check its status before retrying a restored
                  confirmation. Do not send it again as a new transfer.
                </Text>
                <Text
                  testID="confirmation-blocked"
                  style={[styles.muted, compactRecovery && styles.compactWarningText]}
                >
                  PIN retry is locked until the server confirms that no result is recorded for this
                  confirmation key.
                </Text>
              </View>
            </>
          ) : (
            <>
              <View style={styles.rejectionBreakdown} testID="quote-summary">
                <View
                  style={[
                    styles.reviewRow,
                    styles.rejectionRow,
                    compactRecovery && styles.compactReviewRow,
                  ]}
                >
                  <Text style={styles.reviewLabel}>Amount</Text>
                  <Text style={styles.reviewValue}>{money(quote.amountMinor)}</Text>
                </View>
                <View
                  style={[
                    styles.reviewRow,
                    styles.rejectionRow,
                    compactRecovery && styles.compactReviewRow,
                  ]}
                >
                  <Text style={styles.reviewLabel}>Fee</Text>
                  <Text style={styles.reviewValue}>{money(quote.feeMinor)}</Text>
                </View>
                <View
                  style={[
                    styles.reviewRow,
                    styles.rejectionRow,
                    compactRecovery && styles.compactReviewRow,
                  ]}
                >
                  <Text style={styles.reviewLabel}>VAT</Text>
                  <Text style={styles.reviewValue}>{money(quote.vatMinor)}</Text>
                </View>
                <View
                  style={[
                    styles.reviewRow,
                    styles.rejectionTotal,
                    compactRecovery && styles.compactReviewRow,
                  ]}
                >
                  <Text style={styles.reviewTotalLabel}>Total</Text>
                  <Text style={styles.reviewTotalValue}>{money(quote.totalDebitMinor)}</Text>
                </View>
              </View>
              <Text testID="pending-notice" style={styles.muted}>
                At the last check, the server had no recorded result for this key. Retry the same
                confirmation; do not send a new transfer.
              </Text>
              <Text style={styles.reviewExpiry}>
                Quote expires: {new Date(quote.expiresAt).toLocaleString()}
              </Text>
            </>
          )}
          {!!error && (
            <Text
              style={canRetry ? styles.muted : styles.error}
              testID="send-error"
              accessibilityRole="alert"
            >
              {error}
            </Text>
          )}
          {!pinnedRecovery && (
            <View style={styles.recoveryActions}>
              {canRetry && (
                <Button
                  label="Enter transaction PIN"
                  onPress={() => {
                    setError('');
                    setRecoveryPinStep(true);
                  }}
                  disabled={!canRetry}
                  loading={busy}
                />
              )}
              <Button
                label={
                  !canRetry && !recoverySessionChanged ? 'Check status' : 'Check transfer status'
                }
                variant={canRetry ? 'outline' : 'primary'}
                onPress={check}
                loading={busy}
              />
              {!canRetry && (
                <Button
                  label="Get help"
                  variant="outline"
                  onPress={() => navigation.navigate('Support')}
                />
              )}
            </View>
          )}
        </ScrollView>
        {pinnedRecovery && (
          <View style={styles.compactPinnedActions}>
            <Button
              label={recoverySessionChanged ? 'Check transfer status' : 'Check status'}
              onPress={check}
              loading={busy}
            />
            <Button
              label="Get help"
              variant="outline"
              onPress={() => navigation.navigate('Support')}
            />
          </View>
        )}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {(pending || receipt || storageError) && <Text style={styles.title}>Send money</Text>}
      {!!storageError && <Text style={styles.error}>{storageError}</Text>}
      {!!error && lookup !== 'noMatch' && lookup !== 'unavailable' && (
        <Text style={styles.error} testID="send-error">
          {error}
        </Text>
      )}
      {!ready && <Text style={styles.muted}>Loading recovery state…</Text>}
      {ready && !storageError && !receipt && (
        <>
          {pending && (
            <Text testID="pending-notice">
              A transfer needs recovery. Check its status before retrying a restored confirmation.
              Do not send it again as a new transfer.
            </Text>
          )}
          {!pending && (
            <>
              <Text style={styles.fieldLabel}>MonieNaija account number</Text>
              <TextInput
                testID="recipient-number"
                accessibilityLabel="MonieNaija account number"
                style={styles.input}
                keyboardType="number-pad"
                maxLength={10}
                placeholder="Enter MonieNaija account number"
                value={identifier}
                onChangeText={(v) => {
                  setIdentifier(v.replace(/\D/g, '').slice(0, 10));
                  setSelectedSaved(null);
                  setSelected(false);
                  setRecipient(null);
                  setQuote(null);
                  setPin('');
                }}
              />
              {lookup === 'checking' && (
                <View style={styles.checkingRow} testID="lookup-checking">
                  <ActivityIndicator
                    size="small"
                    color={theme.colors.board.green}
                    accessibilityLabel="Checking recipient"
                  />
                  <Text style={styles.muted}>Checking this account…</Text>
                </View>
              )}

              {(lookup === 'noMatch' || lookup === 'unavailable') && (
                <View
                  style={[styles.lookupNotice, lookup === 'noMatch' && styles.lookupNoticeMiss]}
                  accessibilityRole="alert"
                >
                  <Text style={styles.matchTitle} testID="send-error">
                    {error}
                  </Text>
                  <Text style={styles.muted}>
                    {lookup === 'noMatch'
                      ? 'Check the account number and try again.'
                      : 'No recipient has been confirmed. This does not mean the account is unregistered.'}
                  </Text>
                </View>
              )}
              {lookup !== 'verified' && lookup !== 'noMatch' && lookup !== 'unavailable' && (
                <>
                  <Text style={styles.muted}>
                    Enter an account number, search, or choose a recipient below.
                  </Text>
                  {/* Searchable Recent + Saved beneficiaries — launch scope is MonieNaija accounts. */}
                  <TextInput
                    testID="beneficiary-search"
                    style={styles.input}
                    placeholder="Search name or account number"
                    accessibilityLabel="Search recipients"
                    value={search}
                    onChangeText={setSearch}
                  />
                  {(() => {
                    const needle = search.trim().toLowerCase();
                    const savedRows = beneficiaries
                      .filter(
                        (b) =>
                          b.isActive &&
                          b.receivingNumber &&
                          b.beneficiaryType !== 'BANK_ACCOUNT' &&
                          b.saved !== false,
                      )
                      .map((b) => ({
                        key: `saved-${b.id}`,
                        label: `Saved: ${b.nickname}`,
                        number: b.receivingNumber as string,
                        saved: b,
                      }));
                    const recentRows = recent
                      .filter((r) => !savedRows.some((s) => s.number === r.receivingNumber))
                      .map((r) => ({
                        key: `recent-${r.receivingNumber}`,
                        label: r.display,
                        number: r.receivingNumber,
                        saved: null,
                      }));
                    const matches = (row: { label: string; number: string }) =>
                      !needle ||
                      row.label.toLowerCase().includes(needle) ||
                      row.number.replace(/\D/g, '').includes(needle);
                    const sections = [
                      {
                        title: 'Recent',
                        rows: recentRows.filter(matches),
                        failed: recentReadFailed,
                      },
                      {
                        title: 'Saved',
                        rows: savedRows.filter(matches),
                        failed: savedReadFailed,
                      },
                    ];
                    return sections.map((section) => (
                      <View key={section.title} style={styles.recipientSection}>
                        <Text style={styles.sectionTitle}>{section.title}</Text>
                        {section.rows.map((row) => (
                          <TouchableOpacity
                            key={row.key}
                            accessibilityRole="button"
                            accessibilityLabel={`${row.label}, account ending ${row.number.slice(-4)}`}
                            testID={`beneficiary-${row.key}`}
                            style={styles.beneficiaryRow}
                            onPress={() => {
                              setIdentifier(row.number);
                              setSelectedSaved(row.saved);
                              setRecipient(null);
                              setQuote(null);
                              setPin('');
                            }}
                          >
                            <View style={styles.beneficiaryIcon}>
                              <Feather name="user" size={16} color={theme.colors.board.green} />
                            </View>
                            <View style={styles.beneficiaryCopy}>
                              <Text style={styles.beneficiaryName} numberOfLines={1}>
                                {row.label}
                              </Text>
                              <Text style={styles.beneficiaryNumber}>{maskNumber(row.number)}</Text>
                            </View>
                            <Feather
                              name="chevron-right"
                              size={16}
                              color={theme.colors.neutral.slate}
                            />
                          </TouchableOpacity>
                        ))}
                        {section.failed ? (
                          <Text style={styles.muted}>
                            {section.title} recipients couldn’t be loaded.
                          </Text>
                        ) : section.rows.length === 0 ? (
                          <Text style={styles.muted}>
                            {needle
                              ? 'No matching recipients.'
                              : `No ${section.title.toLowerCase()} recipients yet.`}
                          </Text>
                        ) : null}
                      </View>
                    ));
                  })()}
                </>
              )}
            </>
          )}
          {!pending && (lookup === 'noMatch' || lookup === 'unavailable') && (
            <View style={styles.lookupActions}>
              <Button
                label={lookup === 'noMatch' ? 'Check another number' : 'Try again'}
                onPress={() => {
                  if (lookup === 'noMatch') setIdentifier('');
                  else {
                    lookupKey.current = null;
                    setLookupRetry((value) => value + 1);
                  }
                }}
              />
              <Button
                label="Back to Home"
                variant="outline"
                onPress={() => navigation.navigate('Home')}
              />
            </View>
          )}
          {!pending && !recipient && lookup !== 'noMatch' && lookup !== 'unavailable' && (
            <Button
              testID="recipient-continue-disabled"
              label="Continue"
              disabled
              style={styles.entryContinue}
            />
          )}
          {recipient && !selected && !pending && (
            <View style={styles.matchNotice}>
              <Text style={styles.matchTitle}>MonieNaija account found</Text>
              <Text style={styles.muted}>Select this match if it is your recipient.</Text>
            </View>
          )}
          {recipient && (
            <View style={styles.recipientCard} testID="recipient-name">
              <View style={styles.recipientBadge}>
                <Feather name="check-circle" size={20} color={theme.colors.board.green} />
              </View>
              <View style={styles.recipientCopy}>
                <Text style={styles.recipientText}>{recipient.display}</Text>
                <Text style={styles.recipientNumber}>{maskNumber(recipient.receivingNumber)}</Text>
              </View>
            </View>
          )}
          {/* F02 — the matched holder is shown, then explicitly selected before any amount. */}
          {recipient && !selected && !pending && (
            <Button
              testID="select-recipient"
              label="Select recipient"
              style={styles.entryContinue}
              onPress={() => setSelected(true)}
            />
          )}
          {recipient && selected && !pending && (
            <>
              <Button
                label="Save recipient"
                variant="outline"
                onPress={saveRecipient}
                loading={busy}
              />
              <Text style={styles.fieldLabel}>Amount in NGN</Text>
              <TextInput
                testID="send-amount"
                accessibilityLabel="Amount in NGN"
                style={styles.input}
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={(v) => {
                  setAmount(v.replace(/[,\s]/g, ''));
                  setQuote(null);
                  setPin('');
                }}
              />
              {/* Board 06 quick-amount chips. */}
              <View style={styles.chipRow}>
                {['1000', '2000', '5000', '10000'].map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    accessibilityRole="button"
                    accessibilityLabel={`Set amount ${preset} naira`}
                    accessibilityState={{ selected: amount === preset }}
                    style={[styles.chip, amount === preset && styles.chipActive]}
                    onPress={() => {
                      setAmount(preset);
                      setQuote(null);
                      setPin('');
                    }}
                  >
                    <Text style={[styles.chipText, amount === preset && styles.chipTextActive]}>
                      ₦{Number(preset).toLocaleString('en-NG')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Button label="Review fees" onPress={getQuote} loading={busy} />
            </>
          )}
          {quote && (
            <View style={styles.reviewCard} testID="quote-summary">
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>Amount</Text>
                <Text style={styles.reviewValue}>{money(quote.amountMinor)}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>Fee</Text>
                <Text style={styles.reviewValue}>{money(quote.feeMinor)}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>VAT</Text>
                <Text style={styles.reviewValue}>{money(quote.vatMinor)}</Text>
              </View>
              <View style={[styles.reviewRow, styles.reviewTotalRow]}>
                <Text style={styles.reviewTotalLabel}>Total</Text>
                <Text style={styles.reviewTotalValue}>{money(quote.totalDebitMinor)}</Text>
              </View>
              <Text style={styles.reviewExpiry}>
                Quote expires: {new Date(quote.expiresAt).toLocaleString()}
              </Text>
              {quoteExpiredEffective ? (
                // ARENA 20 — N18 (v8 p43): expired pricing is surfaced for review, never
                // silently confirmed. "Get updated quote" re-quotes the same recipient/amount.
                <View testID="quote-expired-refresh">
                  <Text style={styles.refreshTitle}>Let's refresh your quote</Text>
                  <Text style={styles.refreshBody}>
                    This quote has expired. Review the updated amount and fees before confirming.
                  </Text>
                  <Button
                    label="Get updated quote"
                    loading={busy}
                    onPress={() => {
                      setQuoteExpired(false);
                      void getQuote();
                    }}
                  />
                  <Button label="Cancel" variant="outline" disabled={busy} onPress={reset} />
                </View>
              ) : isDefinitivelyRejected(pending) ? (
                <Text testID="rejected-confirmation">
                  This quote cannot be confirmed again. Check status to clear its recovery record;
                  request a fresh quote before any later attempt.
                </Text>
              ) : pending && !canRetry ? (
                <Text testID="confirmation-blocked">
                  PIN retry is locked until the server confirms that no result is recorded for this
                  confirmation key.
                </Text>
              ) : (
                <>
                  <Text style={styles.fieldLabel}>Transaction PIN</Text>
                  <TextInput
                    testID="send-pin"
                    accessibilityLabel="Transaction PIN"
                    style={styles.input}
                    secureTextEntry
                    keyboardType="number-pad"
                    maxLength={12}
                    value={pin}
                    onChangeText={setPin}
                  />
                  <Button
                    label={pending ? 'Retry same confirmation' : 'Confirm transfer'}
                    onPress={confirm}
                    disabled={!canRetry}
                    loading={busy}
                  />
                </>
              )}
            </View>
          )}
          {pending && (
            <Button
              label="Check transfer status"
              variant="outline"
              onPress={check}
              loading={busy}
            />
          )}
        </>
      )}
      {receipt && quote && (
        <View style={styles.summary} testID="transfer-receipt">
          <Text style={styles.title}>Transfer completed</Text>
          <Text>Recipient: {recipient?.display}</Text>
          <Text>Amount: {money(quote.amountMinor)}</Text>
          <Text>Fee: {money(quote.feeMinor)}</Text>
          <Text>VAT: {money(quote.vatMinor)}</Text>
          <Text>Total debit: {money(quote.totalDebitMinor)}</Text>
          <Text>Reference: {receipt.paymentReference ?? receipt.id}</Text>
          <Button
            label="Transaction history"
            variant="outline"
            onPress={() => navigation.navigate('Transactions')}
          />
          {pending && (
            <Button
              label="Check transfer status"
              variant="outline"
              onPress={check}
              loading={busy}
            />
          )}
          {!pending && <Button label="Make another transfer" onPress={reset} />}
        </View>
      )}
    </ScrollView>
  );
};
const styles = StyleSheet.create({
  rejectionBreakdown: {
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 14,
    overflow: 'hidden',
  },
  rejectionRow: {
    marginHorizontal: 14,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.board.hairline,
  },
  rejectionTotal: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: theme.colors.board.cream,
  },
  rejectionHero: {
    backgroundColor: '#ffebdd',
    borderRadius: 20,
    alignItems: 'center',
    padding: 22,
    gap: 12,
  },
  rejectionIcon: {
    width: 54,
    height: 54,
    borderWidth: 2,
    borderColor: '#fa751d',
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialAvatar: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: theme.colors.board.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialText: {
    color: theme.colors.board.ink,
    fontSize: 20,
    fontWeight: '700',
  },
  recoveryContent: {
    flexGrow: 1,
    backgroundColor: theme.colors.neutral.white,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  recoveryReviewContent: { gap: 12 },
  compactReviewHeading: { fontSize: 22 },
  compactReviewRow: { paddingVertical: 8 },
  recoveryScreen: { flex: 1, backgroundColor: theme.colors.neutral.white },
  compactPinnedActions: {
    paddingHorizontal: 12,
    paddingBottom: 8,
    paddingTop: 6,
    gap: 6,
    backgroundColor: theme.colors.neutral.white,
  },
  compactRecoveryContent: { padding: 12, gap: 8 },
  compactRecoveryArt: { width: 84, height: 55, marginTop: 0 },
  compactRecipientCard: { padding: 8 },
  compactInitialAvatar: { width: 42, height: 42 },
  compactWarningText: { fontSize: 12, lineHeight: 14 },
  compactRecoveryTitle: { fontSize: 20 },
  compactRecoveryWarning: { padding: 10, gap: 3 },
  recoveryHeading: {
    fontSize: 25,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  recoveryArt: { width: 200, height: 165, alignSelf: 'center', marginTop: 12 },
  recoveryHeroTitle: {
    fontSize: 23,
    fontWeight: '700',
    textAlign: 'center',
    color: theme.colors.board.ink,
  },
  recoveryDescription: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    color: theme.colors.neutral.slate,
  },
  recoveryWarning: {
    backgroundColor: theme.colors.board.cream,
    borderRadius: 14,
    padding: theme.spacing.md,
    gap: 6,
  },
  recoveryWarningTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  recoveryActions: { marginTop: 'auto', gap: 8, paddingTop: 12 },
  container: {
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
    backgroundColor: theme.colors.neutral.white,
    flexGrow: 1,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  muted: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
  },
  fieldLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  // ARENA 20 — N18 expired-quote refresh state (v8 p43).
  refreshTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
  },
  refreshBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
    marginBottom: theme.spacing.sm,
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: theme.spacing.md,
    fontSize: theme.typography.sizes.base,
    color: theme.colors.board.ink,
    backgroundColor: theme.colors.neutral.white,
  },
  lookupNotice: {
    backgroundColor: theme.colors.board.mintChip,
    borderRadius: 14,
    padding: theme.spacing.lg,
    gap: 8,
  },
  lookupNoticeMiss: { backgroundColor: theme.colors.board.peach },
  lookupActions: { marginTop: 'auto', gap: theme.spacing.sm },
  matchNotice: {
    backgroundColor: theme.colors.board.mint,
    borderRadius: 14,
    padding: theme.spacing.md,
    gap: 4,
  },
  matchTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  recipientCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.board.mint,
    borderRadius: 14,
    padding: theme.spacing.md,
  },
  recipientBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.colors.neutral.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recipientCopy: { flex: 1 },
  recipientText: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  recipientNumber: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.greenDeep,
    marginTop: 2,
    letterSpacing: 0.5,
  },
  recipientSection: { gap: 8 },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  entryContinue: { marginTop: 'auto' },
  beneficiaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surface.white,
  },
  beneficiaryIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: theme.colors.board.tileMint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  beneficiaryCopy: { flex: 1 },
  beneficiaryName: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  beneficiaryNumber: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginTop: 1,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    backgroundColor: theme.colors.board.mintChip,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  chipActive: {
    backgroundColor: theme.colors.board.green,
    borderColor: theme.colors.board.green,
  },
  chipText: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.greenDeep,
  },
  chipTextActive: {
    color: theme.colors.neutral.white,
  },
  reviewCard: {
    backgroundColor: theme.colors.surface.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 14,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  reviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
    gap: theme.spacing.md,
  },
  reviewLabel: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  reviewValue: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.board.ink,
  },
  reviewTotalRow: {
    backgroundColor: theme.colors.board.cream,
    borderRadius: 10,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  reviewTotalLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  reviewTotalValue: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  reviewExpiry: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    marginTop: theme.spacing.xs,
  },
  summary: {
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
    backgroundColor: theme.colors.surface.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 14,
  },
  error: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
  },
  checkingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
});
