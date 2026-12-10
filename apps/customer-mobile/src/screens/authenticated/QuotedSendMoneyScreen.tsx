import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { theme } from '../../theme';
import { ApiClient } from '../../services/api-client';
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
}
interface QuoteStatus extends Quote {
  sessionMatches: boolean;
  receipt: Receipt | null;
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
    typeof p.recipient.display === 'string'
  );
}

/** One outstanding confirmation per owner. No PIN is persisted or put in navigation state. */
export const QuotedSendMoneyScreen: React.FC = () => {
  const ownerId = useAuthStore((s) => s.customerId);
  // Discard all in-memory recipient, receipt and PIN state when the signed-in owner changes.
  return <QuotedSendMoneyForOwner key={ownerId ?? 'missing'} ownerId={ownerId} />;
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
  const [walletId, setWalletId] = useState('');
  const [beneficiaries, setBeneficiaries] = useState<SavedBeneficiary[]>([]);
  const [recent, setRecent] = useState<RecentRecipient[]>([]);
  const [selectedSaved, setSelectedSaved] = useState<SavedBeneficiary | null>(null);
  const [search, setSearch] = useState('');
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
            setCanRetry(false);
            setPending(value);
            setQuote(value.quote);
            setRecipient(value.recipient);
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
          if (alive) setRecent(recents);
        } catch {
          /* Recents are optional; the account-number field always works. */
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
    const candidate = identifier.trim();
    // Launch scope: MonieNaija accounts only — a 10-digit account number.
    if (!/^\d{10}$/.test(candidate)) {
      setError('Enter the 10-digit MonieNaija account number.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    setRecipient(null);
    setQuote(null);
    try {
      const r = await ApiClient.get<Recipient>(
        `${base}/transfer-recipient?identifier=${encodeURIComponent(candidate)}&currency=NGN`,
      );
      if (r.status !== 'ACTIVE' || !r.walletId || !r.ownerId)
        throw new Error('Recipient unavailable');
      if (
        selectedSaved?.recipientId &&
        (selectedSaved.recipientId !== r.ownerId || selectedSaved.recipientType !== r.ownerType)
      )
        throw new Error('Saved recipient identity changed');
      setRecipient(r);
    } catch (err) {
      // Confirmed no-match from the resolver (HTTP 404): the number is not a MonieNaija account.
      const status = (err as { status?: number } | null)?.status;
      if (status === 404) {
        setError('No MonieNaija account found');
      } else {
        setError('Could not verify this recipient. Check the number and try again.');
      }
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
  const confirm = async () => {
    if (inFlight.current || !quote || !recipient || !ownerId || !canRetry) return;
    if (!/^\d{4,12}$/.test(pin)) {
      setError('Enter your 4–12 digit transaction PIN.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    const secret = pin;
    setPin('');
    try {
      const record: Pending = pending ?? {
        ownerId,
        quote,
        recipient,
        key: `confirm:${quote.quoteId}`,
      };
      if (!pending) {
        await SecureStorage.setDurable(storageKey, JSON.stringify(record));
        setPending(record);
      }
      const result = await ApiClient.post<Receipt>(
        `${base}/transfer-quotes/${encodeURIComponent(record.quote.quoteId)}/confirm`,
        { pin: secret },
        { idempotencyKey: record.key, preserveSessionOn401: true },
      );
      await finish(record, result);
    } catch (err) {
      // ARENA 20 correction — an unfunded confirm is a DEFINITIVE rejection, not an unknown
      // outcome: the backend recorded the failed transfer and rolled the journal back, so
      // nothing was debited (verified live — HTTP 422, error code INSUFFICIENT_FUNDS).
      // Clear the recovery record so the customer can send again with a fresh quote once the
      // wallet is funded; every other failure keeps genuine unknown-outcome recovery.
      const failure = err as { status?: number; code?: string } | null;
      if (failure?.status === 422 && failure?.code === 'INSUFFICIENT_FUNDS') {
        try {
          await SecureStorage.removeDurable(storageKey);
        } catch {
          setError(
            'This transfer was rejected for insufficient balance and nothing was debited. Check transaction history before trying again.',
          );
          return;
        }
        setPending(null);
        setQuote(null);
        setPin('');
        setCanRetry(true);
        setError(
          'This transfer was rejected: your wallet does not have enough money. Nothing was debited. Check your balance and start the transfer again when you are ready.',
        );
        return;
      }
      setError(
        'The outcome may be unknown. Check status or retry this exact confirmation; do not start a new transfer.',
      );
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };
  const check = async () => {
    if (inFlight.current || !pending) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const status = await ApiClient.get<QuoteStatus>(
        `${base}/transfer-quotes/${encodeURIComponent(pending.quote.quoteId)}`,
      );
      if (status.status === 'USED' && status.receipt) await finish(pending, status.receipt);
      else if (status.status === 'ACTIVE') {
        setCanRetry(status.sessionMatches);
        setError(
          status.sessionMatches
            ? 'Not completed yet. You may retry this same confirmation with your PIN.'
            : 'This quote belongs to an earlier session. Check status again after it expires; confirmation cannot move to a new session.',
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
      setError(
        'Status is unavailable for this session. Check history or contact support before trying again.',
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
      <Text style={styles.title}>Send money</Text>
      {!!storageError && <Text style={styles.error}>{storageError}</Text>}
      {!!error && (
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
                style={styles.input}
                keyboardType="number-pad"
                maxLength={10}
                placeholder="0123456789"
                value={identifier}
                onChangeText={(v) => {
                  setIdentifier(v);
                  setSelectedSaved(null);
                  setRecipient(null);
                  setQuote(null);
                }}
              />
              <Button label="Verify recipient" onPress={verify} loading={busy} />

              {/* Searchable Recent + Saved beneficiaries — launch scope is MonieNaija accounts. */}
              <Text style={styles.fieldLabel}>Recipients</Text>
              <TextInput
                testID="beneficiary-search"
                style={styles.input}
                placeholder="Search recipients"
                value={search}
                onChangeText={setSearch}
              />
              {(() => {
                const needle = search.trim().toLowerCase();
                const savedRows = beneficiaries
                  .filter((b) => b.isActive && b.receivingNumber)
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
                const rows = [...savedRows, ...recentRows].filter(
                  (row) =>
                    !needle ||
                    row.label.toLowerCase().includes(needle) ||
                    row.number.replace(/\D/g, '').includes(needle),
                );
                if (rows.length === 0) {
                  return (
                    <Text style={styles.muted}>
                      {needle
                        ? 'No recipients match your search.'
                        : 'No saved or recent recipients yet. Enter an account number above.'}
                    </Text>
                  );
                }
                return rows.map((row) => (
                  <TouchableOpacity
                    key={row.key}
                    accessibilityRole="button"
                    testID={`beneficiary-${row.key}`}
                    style={styles.beneficiaryRow}
                    onPress={() => {
                      setIdentifier(row.number);
                      setSelectedSaved(row.saved);
                      setRecipient(null);
                      setQuote(null);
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
                    <Feather name="chevron-right" size={16} color={theme.colors.neutral.slate} />
                  </TouchableOpacity>
                ));
              })()}
            </>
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
          {recipient && !pending && (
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
                style={styles.input}
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={(v) => {
                  setAmount(v);
                  setQuote(null);
                }}
              />
              {/* Board 06 quick-amount chips. */}
              <View style={styles.chipRow}>
                {['1000', '2000', '5000', '10000'].map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    accessibilityRole="button"
                    style={[styles.chip, amount === preset && styles.chipActive]}
                    onPress={() => {
                      setAmount(preset);
                      setQuote(null);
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
                <Text style={styles.reviewLabel}>Amount:</Text>
                <Text style={styles.reviewValue}>{money(quote.amountMinor)}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>Fee:</Text>
                <Text style={styles.reviewValue}>{money(quote.feeMinor)}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>VAT:</Text>
                <Text style={styles.reviewValue}>{money(quote.vatMinor)}</Text>
              </View>
              <View style={[styles.reviewRow, styles.reviewTotalRow]}>
                <Text style={styles.reviewTotalLabel}>Total debit:</Text>
                <Text style={styles.reviewTotalValue}>{money(quote.totalDebitMinor)}</Text>
              </View>
              <Text style={styles.reviewExpiry}>
                Quote expires: {new Date(quote.expiresAt).toLocaleString()}
              </Text>
              <Text style={styles.fieldLabel}>Transaction PIN</Text>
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
  muted: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  fieldLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: theme.spacing.md,
    fontSize: theme.typography.sizes.base,
    color: theme.colors.board.ink,
    backgroundColor: theme.colors.neutral.white,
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
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
});
