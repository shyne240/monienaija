import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { limitRefusal } from '../../utils/limit-refusal';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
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
import {
  AmountStep,
  formatNaira as money,
  PinStep,
  RecipientSummary,
  SaveRecipientSwitch,
  toMinor as minor,
  TransferBreakdown,
} from '../../components/TransferSteps';
import {
  FoundNotice,
  NoMatchNotice,
  RecipientEntry,
  UnavailableNotice,
} from '../../components/RecipientEntry';
import { useRecipientBook, type SavedRecipient } from '../../services/recipient-book';
import { useStepBack } from '../../hooks/use-step-back';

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
  /** The customer's own note, sent again unchanged if this same confirmation is retried. */
  note?: string;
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

/** 150050 becomes 1500.50, the way the amount box holds it. */
function amountFromMinor(minorUnits: string | undefined): string {
  if (!minorUnits || !/^[1-9]\d{0,14}$/.test(minorUnits)) return '';
  const digits = minorUnits.padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function maskNumber(value: string): string {
  return `MonieNaija · ••••\u00a0${value.slice(-4)}`;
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

/** The PIN is checked before anything is recorded, so this refusal means nothing was sent. */
function isWrongPin(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    /invalid transaction pin|pin verification failed/i.test(error.message)
  );
}

function currentCustomerSessionId(): string | null {
  const sessionId = useAuthStore.getState().session?.sessionId;
  return typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : null;
}

/** One outstanding confirmation per owner. No PIN is persisted or put in navigation state. */
export const QuotedSendMoneyScreen: React.FC<{
  route?: { params?: { identifier?: string; amountMinor?: string; note?: string } };
}> = ({ route }) => {
  const ownerId = useAuthStore((s) => s.customerId);
  const sessionId = useAuthStore((s) => s.session?.sessionId ?? null);
  // Discard all in-memory recipient, receipt and PIN state when the owner or session changes:
  // a NOT_FOUND retry authorization must die with the session that earned it (ARENA 17).
  return (
    <QuotedSendMoneyForOwner
      key={`${ownerId ?? 'missing'}:${sessionId ?? 'missing'}`}
      ownerId={ownerId}
      initialIdentifier={route?.params?.identifier ?? ''}
      initialAmount={amountFromMinor(route?.params?.amountMinor)}
      initialNote={route?.params?.note ?? ''}
    />
  );
};

const QuotedSendMoneyForOwner: React.FC<{
  ownerId: string | null | undefined;
  /** Set when "To Banks" hands over a MonieNaija account number. */
  initialIdentifier: string;
  /** Set when a scanned request asks for an amount. The customer can change both. */
  initialAmount: string;
  initialNote: string;
}> = ({ ownerId, initialIdentifier, initialAmount, initialNote }) => {
  const navigation = useNavigation<any>();
  const { width, height } = useWindowDimensions();
  const compactRecovery = width <= 340 && height <= 640;
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  // Only a confirmed 422 insufficient-funds outcome can populate this terminal view.
  const [terminalRejection, setTerminalRejection] = useState<Pending | null>(null);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [amount, setAmount] = useState(initialAmount);
  const [note, setNote] = useState(initialNote);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [canRetry, setCanRetry] = useState(true);
  const [recoverySessionChanged, setRecoverySessionChanged] = useState(false);
  const [recoveryPinStep, setRecoveryPinStep] = useState(false);
  const [pinStep, setPinStep] = useState(false);
  const [selected, setSelected] = useState(false);
  /** F02 — saving is optional and stays off until the customer turns it on. */
  const [saveRecipient, setSaveRecipient] = useState(false);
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
            : receipt
              ? 'Transfer complete'
              : quote
                ? pinStep
                  ? 'Transaction PIN'
                  : 'Review transfer'
                : selected
                  ? 'Transfer'
                  : 'To MonieNaija',
    });
  }, [
    navigation,
    terminalRejection,
    pending,
    canRetry,
    recoveryPinStep,
    quote,
    receipt,
    pinStep,
    selected,
  ]);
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
  const book = useRecipientBook();
  const [selectedSaved, setSelectedSaved] = useState<SavedRecipient | null>(null);
  /**
   * ARENA 20 F01 — automatic lookup replaces the manual "Verify recipient" button.
   * Distinct states: idle (incomplete input), checking, verified, noMatch (definitive 404),
   * unavailable (transport/server trouble — never a no-match). Progression stays closed until
   * the customer explicitly selects the matched holder (F02).
   */
  const [lookup, setLookup] = useState<
    'idle' | 'checking' | 'verified' | 'noMatch' | 'unavailable'
  >('idle');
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
  // The server refuses this too; saying so here saves the customer three wasted steps.
  const isOwnAccount = Boolean(
    recipient && (recipient.ownerId === ownerId || recipient.walletId === walletId),
  );
  const alreadySaved =
    !!recipient &&
    book.saved.some(
      (row) =>
        !row.bankCode &&
        row.number === recipient.receivingNumber.replace(/\D/g, '') &&
        // A number that has moved to someone else is not this saved recipient.
        (!row.saved?.recipientId || row.saved.recipientId === recipient.ownerId),
    );
  const selectRecipient = () => {
    if (!recipient) return;
    setSelected(true);
    if (!saveRecipient || alreadySaved) return;
    // Saving never holds up or cancels the transfer.
    ApiClient.post('/customers/me/beneficiaries', {
      beneficiaryIdentifier: recipient.receivingNumber,
      nickname: recipient.display,
    })
      .then(book.reload)
      .catch(() =>
        setError('This recipient could not be saved. You can still continue with the transfer.'),
      );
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
  /**
   * A refused PIN stopped the confirmation before anything was recorded. A first attempt drops its
   * recovery record and stays on the PIN step; a recovery attempt keeps the record it started from.
   * If the record cannot be dropped the normal status check stays in charge.
   */
  const forgetUnsent = async (record: Pending): Promise<boolean> => {
    if (pending) {
      retryAuthorizedSessionId.current = currentCustomerSessionId();
      setCanRetry(true);
      return true;
    }
    try {
      await SecureStorage.removeDurable(storageKey);
    } catch {
      return false;
    }
    setPending(null);
    setQuote(record.quote);
    setCanRetry(true);
    return true;
  };
  /** A limit is a clear refusal: go back to the amount instead of asking for a status check. */
  const dropRefused = async (): Promise<boolean> => {
    try {
      await SecureStorage.removeDurable(storageKey);
    } catch {
      return false;
    }
    retryAuthorizedSessionId.current = null;
    setPending(null);
    setQuote(null);
    setCanRetry(true);
    return true;
  };
  const confirm = async (secret: string) => {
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
      setError(
        'Your session changed after status was checked. Check status again before retrying this confirmation.',
      );
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    const record: Pending = pending ?? {
      ownerId,
      quote,
      recipient,
      key: `confirm:${quote.quoteId}`,
      ...(note.trim() ? { note: note.trim() } : {}),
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
        { pin: secret, ...(record.note ? { note: record.note } : {}) },
        { idempotencyKey: record.key, preserveSessionOn401: true },
      );
      await finish(record, result);
    } catch (err) {
      if (isDefinitiveInsufficientFunds(err)) {
        await recordInsufficientFundsRejection(record);
      } else if (posted && isWrongPin(err) && (await forgetUnsent(record))) {
        setError(
          'That PIN was not accepted. Nothing was sent. Check your PIN and try again; too many wrong tries will lock it.',
        );
      } else if (posted && limitRefusal(err) && (await dropRefused())) {
        setError(limitRefusal(err)!);
      } else if (posted) {
        setCanRetry(false);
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
        setCanRetry(true);
        setError('This quote expired without a completed transfer. Request a new quote.');
      } else
        setError(
          'This quote is no longer active. Check transaction history and contact support before trying again.',
        );
    } catch {
      setCanRetry(false);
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
    setNote('');
    setError('');
    setLookup('idle');
    setSelected(false);
    setSaveRecipient(false);
    setPinStep(false);
    lookupKey.current = null;
    book.reload();
  };
  const step =
    pending || receipt || terminalRejection
      ? null
      : quote
        ? pinStep
          ? 'pin'
          : 'review'
        : selected
          ? 'amount'
          : null;
  const stepBack = useCallback(() => {
    if (inFlight.current) return;
    setError('');
    if (step === 'pin') setPinStep(false);
    else if (step === 'review') setQuote(null);
    else setSelected(false);
  }, [step]);
  const recoveryBack = useCallback(() => {
    if (!inFlight.current) setRecoveryPinStep(false);
  }, []);
  useStepBack(
    navigation,
    step ? stepBack : pending && canRetry && recoveryPinStep ? recoveryBack : null,
  );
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
        <PinStep
          key="recovery-pin"
          testIDPrefix="send"
          title="Authorise this transfer"
          hint="Enter your transaction PIN to retry the same confirmation."
          busy={busy}
          error={error}
          onComplete={(secret) => void confirm(secret)}
        />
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

  if (receipt && quote) {
    return (
      <ScrollView contentContainerStyle={styles.container} testID="transfer-receipt">
        <View style={styles.successHero}>
          <View style={styles.successIcon}>
            <Feather name="check" size={28} color={theme.colors.neutral.white} />
          </View>
          <Text style={styles.recoveryHeroTitle} accessibilityRole="header">
            Transfer completed
          </Text>
          <Text style={styles.successAmount}>{money(quote.amountMinor)}</Text>
        </View>
        {recipient ? (
          <RecipientSummary
            name={recipient.display}
            detail={maskNumber(recipient.receivingNumber)}
          />
        ) : null}
        <TransferBreakdown
          note={note}
          amountLabel="Amount sent"
          amountMinor={quote.amountMinor}
          feeMinor={quote.feeMinor}
          vatMinor={quote.vatMinor}
          totalMinor={quote.totalDebitMinor}
        />
        <View style={styles.referenceCard}>
          <Text style={styles.reviewLabel}>Reference</Text>
          <Text style={styles.referenceValue} selectable>
            {receipt.paymentReference ?? receipt.id}
          </Text>
        </View>
        {!!error && (
          <Text style={styles.error} testID="send-error" accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={styles.recoveryActions}>
          {pending ? (
            <Button label="Check transfer status" onPress={check} loading={busy} />
          ) : (
            <>
              <Button
                label="View receipt"
                icon="file-text"
                onPress={() =>
                  navigation.navigate('TransactionReceipt', { transactionId: receipt.id })
                }
              />
              <Button label="Make another transfer" variant="outline" onPress={reset} />
            </>
          )}
          <Button
            label="Back to Home"
            variant={pending ? 'outline' : 'text'}
            onPress={() => navigation.navigate('Home')}
          />
        </View>
      </ScrollView>
    );
  }

  if (storageError || !ready) {
    return (
      <View style={styles.container}>
        <Text style={storageError ? styles.error : styles.muted}>
          {storageError || 'Checking for an unfinished transfer…'}
        </Text>
      </View>
    );
  }

  // A recovery record whose quote can no longer be retried: only its status can be checked.
  if (pending && recipient && quote) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <RecipientSummary name={recipient.display} detail={maskNumber(recipient.receivingNumber)} />
        <TransferBreakdown
          note={note}
          amountMinor={quote.amountMinor}
          feeMinor={quote.feeMinor}
          vatMinor={quote.vatMinor}
          totalMinor={quote.totalDebitMinor}
        />
        <View style={styles.recoveryWarning}>
          <Text style={styles.recoveryWarningTitle}>Don’t send again</Text>
          <Text testID="pending-notice" style={styles.muted}>
            {isDefinitivelyRejected(pending)
              ? 'This payment was not completed and cannot be confirmed again. Check its status to clear it.'
              : 'We are still confirming this payment. Check its status before starting another one.'}
          </Text>
        </View>
        {!!error && (
          <Text style={styles.error} testID="send-error" accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={styles.recoveryActions}>
          <Button label="Check transfer status" onPress={check} loading={busy} />
          <Button
            label="Get help"
            variant="outline"
            onPress={() => navigation.navigate('Support')}
          />
        </View>
      </ScrollView>
    );
  }

  if (recipient && quote && pinStep && !quoteExpiredEffective) {
    return (
      <PinStep
        testIDPrefix="send"
        hint={`${money(quote.totalDebitMinor)} to ${recipient.display}`}
        busy={busy}
        error={error}
        onComplete={(secret) => void confirm(secret)}
      />
    );
  }

  if (recipient && quote) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <RecipientSummary
          testID="recipient-name"
          name={recipient.display}
          detail={maskNumber(recipient.receivingNumber)}
        />
        {quoteExpiredEffective ? (
          // N18: expired pricing is refreshed for review, never silently confirmed.
          <View style={styles.recoveryWarning} testID="quote-expired-refresh">
            <Text style={styles.recoveryWarningTitle}>Let’s refresh your quote</Text>
            <Text style={styles.muted}>
              This quote has expired. Review the updated amount and fees before confirming.
            </Text>
          </View>
        ) : null}
        <TransferBreakdown
          note={note}
          amountMinor={quote.amountMinor}
          feeMinor={quote.feeMinor}
          vatMinor={quote.vatMinor}
          totalMinor={quote.totalDebitMinor}
        />
        {!!error && (
          <Text style={styles.error} testID="send-error" accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={styles.recoveryActions}>
          {quoteExpiredEffective ? (
            <>
              <Button
                label="Get updated quote"
                loading={busy}
                onPress={() => {
                  setPinStep(false);
                  void getQuote();
                }}
              />
              <Button label="Cancel" variant="outline" disabled={busy} onPress={reset} />
            </>
          ) : (
            <Button
              label="Authorize transfer"
              onPress={() => {
                setError('');
                setPinStep(true);
              }}
            />
          )}
        </View>
      </ScrollView>
    );
  }

  if (recipient && selected) {
    return (
      <AmountStep
        testIDPrefix="send"
        note={note}
        onNote={setNote}
        name={recipient.display}
        detail={maskNumber(recipient.receivingNumber)}
        amount={amount}
        onAmount={(raw) => {
          setAmount(raw);
          setError('');
        }}
        error={error}
        busy={busy}
        onReview={() => void getQuote()}
        onChangeRecipient={() => setSelected(false)}
      />
    );
  }

  const backHome = (
    <Button label="Back to Home" variant="outline" onPress={() => navigation.navigate('Home')} />
  );
  return (
    <RecipientEntry
      numberLabel="MonieNaija account number"
      numberPlaceholder="Enter account number"
      numberTestID="recipient-number"
      number={identifier}
      onNumber={(digits) => {
        setIdentifier(digits);
        setSelectedSaved(null);
        setSaveRecipient(false);
      }}
      hint="Enter their account number, search, or choose a recipient below."
      searchPlaceholder="Search name or account number"
      book={{
        ...book,
        recent: book.recent.filter((row) => !row.bankCode),
        saved: book.saved.filter((row) => !row.bankCode),
      }}
      describe={(row) => maskNumber(row.last4)}
      onPick={(row) => {
        setIdentifier(row.number ?? '');
        setSelectedSaved(row.saved);
      }}
      onViewRecent={() => navigation.navigate('Transactions')}
      onViewSaved={() => navigation.navigate('SavedBeneficiaries')}
      notice={
        error && lookup === 'idle' ? (
          <Text style={styles.error} testID="send-error" accessibilityRole="alert">
            {error}
          </Text>
        ) : null
      }
      status={
        lookup === 'checking' ? (
          <View
            style={styles.checkingRow}
            testID="lookup-checking"
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator size="small" color={theme.colors.board.green} />
            <Text style={styles.muted}>Checking this account…</Text>
          </View>
        ) : lookup === 'noMatch' ? (
          <NoMatchNotice
            testID="send-error"
            title="Not a MonieNaija account"
            body="Check the account number and try again."
            note="Want to send to another bank? Return to Home and choose To Banks."
          />
        ) : lookup === 'unavailable' ? (
          <UnavailableNotice testID="send-error" />
        ) : isOwnAccount ? (
          <NoMatchNotice
            testID="send-error"
            title="This is your own account"
            body="Enter the account number of the person you want to send money to."
          />
        ) : recipient ? (
          <>
            <FoundNotice
              title="MonieNaija account found"
              body="Select this match if it is your recipient."
            />
            <RecipientSummary
              testID="recipient-name"
              name={recipient.display}
              detail={maskNumber(recipient.receivingNumber)}
            />
            {alreadySaved ? null : (
              <SaveRecipientSwitch value={saveRecipient} onChange={setSaveRecipient} />
            )}
            <Text style={styles.muted}>Check the name before continuing.</Text>
          </>
        ) : undefined
      }
      footer={
        lookup === 'noMatch' || isOwnAccount ? (
          <>
            <Button label="Check another number" onPress={() => setIdentifier('')} />
            {backHome}
          </>
        ) : lookup === 'unavailable' ? (
          <>
            <Button
              label="Try again"
              onPress={() => {
                lookupKey.current = null;
                setLookupRetry((value) => value + 1);
              }}
            />
            {backHome}
          </>
        ) : recipient ? (
          <Button testID="select-recipient" label="Select recipient" onPress={selectRecipient} />
        ) : (
          <Button testID="recipient-continue-disabled" label="Continue" disabled />
        )
      }
    />
  );
};
const styles = StyleSheet.create({
  successHero: {
    alignItems: 'center',
    gap: 10,
    padding: 22,
    borderRadius: 20,
    backgroundColor: theme.colors.board.mint,
  },
  successIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.green,
  },
  successAmount: { fontSize: 32, fontWeight: '700', color: theme.colors.board.ink },
  referenceCard: {
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  referenceValue: { fontSize: 14, fontWeight: '600', color: theme.colors.board.ink },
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
  muted: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
  },
  // ARENA 20 — N18 expired-quote refresh state (v8 p43).
  recipientCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.board.mint,
    borderRadius: 14,
    padding: theme.spacing.md,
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
