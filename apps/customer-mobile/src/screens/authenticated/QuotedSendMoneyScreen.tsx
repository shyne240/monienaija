import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ApiClient, ApiError } from '../../services/api-client';
import { SecureStorage } from '../../services/secure-storage';
import { useAuthStore } from '../../store/auth-store';
import { Button } from '../../components/Button';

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
  recipientType?: 'CUSTOMER' | 'AGENT' | null;
  recipientId?: string | null;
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
  definitiveRejection?: 'INSUFFICIENT_FUNDS';
}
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
  return `₦${v.slice(0, -2)}.${v.slice(-2)}`;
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
  // Discard all in-memory recipient, receipt and PIN state when the owner or session changes.
  return (
    <QuotedSendMoneyForOwner
      key={`${ownerId ?? 'missing'}:${sessionId ?? 'missing'}`}
      ownerId={ownerId}
    />
  );
};

const QuotedSendMoneyForOwner: React.FC<{ ownerId: string | null | undefined }> = ({ ownerId }) => {
  const navigation = useNavigation<any>();
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [amount, setAmount] = useState('');
  const [pin, setPin] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [canRetry, setCanRetry] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // A NOT_FOUND read authorizes a retry only for the exact session that performed the read.
  const retryAuthorizedSessionId = useRef<string | null>(null);
  const [walletId, setWalletId] = useState('');
  const [beneficiaries, setBeneficiaries] = useState<SavedBeneficiary[]>([]);
  const [selectedSaved, setSelectedSaved] = useState<SavedBeneficiary | null>(null);
  const storageKey = `p2p.confirm.${ownerId ?? 'missing'}`;
  const base = '/customers/me';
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
            '/customers/me/beneficiaries',
          );
          if (alive) setBeneficiaries(list.items ?? []);
        } catch {
          /* Optional saved recipients; direct lookup remains available. */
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

  const verify = async () => {
    if (inFlight.current || pending) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setRecipient(null);
    setQuote(null);
    try {
      const r = await ApiClient.get<Recipient>(
        `${base}/transfer-recipient?identifier=${encodeURIComponent(identifier.trim())}&currency=NGN`,
      );
      if (r.status !== 'ACTIVE' || !r.walletId || !r.ownerId)
        throw new Error('Recipient unavailable');
      if (
        selectedSaved?.recipientId &&
        (selectedSaved.recipientId !== r.ownerId || selectedSaved.recipientType !== r.ownerType)
      )
        throw new Error('Saved recipient identity changed');
      setRecipient(r);
    } catch {
      setError('Could not verify this recipient. Check the number and try again.');
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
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
        { idempotencyKey: `quote-${Date.now()}-${Math.random().toString(36).slice(2)}` },
      );
      if (
        q.destinationWalletId !== recipient.walletId ||
        q.recipientId !== recipient.ownerId ||
        q.recipientType !== recipient.ownerType ||
        q.amountMinor !== amountMinor ||
        q.currency !== 'NGN'
      )
        throw new Error('Recipient mismatch');
      setQuote(q);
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
  const recordInsufficientFundsRejection = async (record: Pending) => {
    retryAuthorizedSessionId.current = null;
    // Persist the server-confirmed terminal outcome before attempting deletion. If storage
    // remains unavailable, the server will resolve the original key again after a restart.
    const rejectedRecord: Pending = { ...record, definitiveRejection: 'INSUFFICIENT_FUNDS' };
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
      setCanRetry(true);
      setError(INSUFFICIENT_FUNDS_MESSAGE);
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
    if (
      pending &&
      (!retryAuthorizedSessionId.current ||
        retryAuthorizedSessionId.current !== currentCustomerSessionId())
    ) {
      retryAuthorizedSessionId.current = null;
      setCanRetry(false);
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
      setPin('');
      posted = true;
      const result = await ApiClient.post<Receipt>(
        `${base}/transfer-quotes/${encodeURIComponent(record.quote.quoteId)}/confirm`,
        { pin: secret },
        { idempotencyKey: record.key, preserveSessionOn401: true },
      );
      await finish(record, result);
    } catch (error) {
      if (isDefinitiveInsufficientFunds(error)) {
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
    retryAuthorizedSessionId.current = null;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setCanRetry(false);
    setPin('');
    try {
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
          setCanRetry(true);
          setError(INSUFFICIENT_FUNDS_MESSAGE);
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
            setError(
              'Not completed yet. The server has no recorded result for this key; you may retry this same confirmation with your PIN.',
            );
          } else if (!status.sessionMatches) {
            setError(
              'This quote belongs to an earlier session. Confirmation cannot move to a new session.',
            );
          } else {
            setError(
              'Your session changed while checking status. PIN retry remains locked; check status again in the current session.',
            );
          }
          return;
        }

        // ACTIVE alone cannot distinguish a previously rejected key from an unknown outcome.
        // Fail closed unless the server explicitly reports that this exact key has no result.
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
      } else {
        setError(
          'This quote is no longer active. Check transaction history and contact support before trying again.',
        );
      }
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
    setRecipient(null);
    setIdentifier('');
    setAmount('');
    setPin('');
    setError('');
  };
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Send Money</Text>
      {!!storageError && <Text style={styles.error}>{storageError}</Text>}
      {!!error && (
        <Text style={styles.error} testID="send-error">
          {error}
        </Text>
      )}
      {!ready && <Text>Loading recovery state…</Text>}
      {ready && !storageError && !receipt && (
        <>
          {pending && (
            <Text testID="pending-notice">
              {isDefinitivelyRejected(pending)
                ? REJECTED_QUOTE_NOTICE
                : 'A transfer needs recovery. Check its status before retrying a restored confirmation. Do not send it again as a new transfer.'}
            </Text>
          )}
          {!pending && (
            <>
              <Text>Recipient phone or receiving number</Text>
              <TextInput
                testID="recipient-number"
                style={styles.input}
                keyboardType="phone-pad"
                value={identifier}
                onChangeText={(v) => {
                  setIdentifier(v);
                  setSelectedSaved(null);
                  setRecipient(null);
                  setQuote(null);
                }}
              />
              <Button label="Verify recipient" onPress={verify} loading={busy} />
              {beneficiaries
                .filter((b) => b.isActive && b.receivingNumber)
                .map((b) => (
                  <Button
                    key={b.id}
                    label={`Saved: ${b.nickname}`}
                    variant="outline"
                    onPress={() => {
                      setIdentifier(b.receivingNumber!);
                      setSelectedSaved(b);
                      setRecipient(null);
                      setQuote(null);
                    }}
                  />
                ))}
            </>
          )}
          {recipient && (
            <Text testID="recipient-name">
              {recipient.display} · {recipient.ownerType} · {recipient.receivingNumber}
            </Text>
          )}
          {recipient && !pending && (
            <>
              <Button
                label="Save recipient"
                variant="outline"
                onPress={saveRecipient}
                loading={busy}
              />
              <Text>Amount in NGN</Text>
              <TextInput
                testID="send-amount"
                style={styles.input}
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={(v) => {
                  setAmount(v);
                  setQuote(null);
                }}
              />
              <Button label="Review fees" onPress={getQuote} loading={busy} />
            </>
          )}
          {quote && (
            <View style={styles.summary} testID="quote-summary">
              <Text>Amount: {money(quote.amountMinor)}</Text>
              <Text>Fee: {money(quote.feeMinor)}</Text>
              <Text>VAT: {money(quote.vatMinor)}</Text>
              <Text>Total debit: {money(quote.totalDebitMinor)}</Text>
              <Text>Quote expires: {new Date(quote.expiresAt).toLocaleString()}</Text>
              {isDefinitivelyRejected(pending) ? (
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
                  <Text>Transaction PIN</Text>
                  <TextInput
                    testID="send-pin"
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
  container: { padding: 20, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#94A3B8', borderRadius: 8, padding: 12 },
  summary: { gap: 10, padding: 16, backgroundColor: '#E6F0EB', borderRadius: 8 },
  error: { color: '#A00000' },
});
