import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';
import { ApiClient } from '../../services/api-client';
import { SecureStorage } from '../../services/secure-storage';
import { useAuthStore } from '../../store/auth-store';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { getAgentCapabilities } from '../../services/agent-api';
import { theme } from '../../theme';
import { toPressHandler } from '../../utils/press-handler';

const { brand } = theme;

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
  const whole = v.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `₦${whole}.${v.slice(-2)}`;
}
function maskNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length > 4 ? `•••• ${digits.slice(-4)}` : value;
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
  const ownerId = useAuthStore((s) => s.agentId);
  // Discard all in-memory recipient, receipt and PIN state when the signed-in owner changes.
  return <QuotedSendMoneyForOwner key={ownerId ?? 'missing'} ownerId={ownerId} />;
};

const QuotedSendMoneyForOwner: React.FC<{ ownerId: string | null | undefined }> = ({ ownerId }) => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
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
  // N2 fail-closed gate for starting a NEW transfer. A restored pending confirmation/receipt
  // stays reachable below even if the capability is later withdrawn: recovery must not strand.
  const [capability, setCapability] = useState<'loading' | 'allowed' | 'denied'>('loading');
  const inFlight = useRef(false);
  const chipRefs = useRef<Array<{ focus?: () => void } | null>>([]);

  const [beneficiaries, setBeneficiaries] = useState<SavedBeneficiary[]>([]);
  const [selectedSaved, setSelectedSaved] = useState<SavedBeneficiary | null>(null);
  const storageKey = `p2p.confirm.${ownerId ?? 'missing'}`;
  const base = 'api/v1/agents/me';
  useEffect(() => {
    let alive = true;
    // Not a floating promise: restore failures must land in the visible storage-error state
    // rather than becoming an unhandled rejection after the effect has already returned.
    void (async () => {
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
          const caps = await getAgentCapabilities();
          if (alive)
            setCapability(
              caps.evaluations.find((e) => e.canonicalService === 'WALLET_TRANSFER')?.allowed ===
                true
                ? 'allowed'
                : 'denied',
            );
        } catch {
          if (alive) setCapability('denied');
        }
        try {
          const list = await ApiClient.get<{ items: SavedBeneficiary[] }>(`${base}/beneficiaries`);
          if (alive) setBeneficiaries(list.items ?? []);
        } catch {
          /* optional saved recipients */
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
    if (!identifier.trim()) {
      setError('Enter the recipient phone or receiving number to continue.');
      return;
    }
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
      const saved = await ApiClient.post<SavedBeneficiary>(`${base}/beneficiaries`, {
        beneficiaryIdentifier: recipient.receivingNumber,
        nickname: recipient.display,
      });
      setBeneficiaries((items) => [...items.filter((item) => item.id !== saved.id), saved]);
    } catch {
      setError('Could not save this recipient. You can still send using their number.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const getQuote = async () => {
    if (inFlight.current || pending || !recipient) return;
    const amountMinor = minor(amount);
    if (!amountMinor) {
      setError('Enter an amount greater than zero, with at most two decimal places.');
      return;
    }

    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const q = await ApiClient.post<Quote>(
        `${base}/transfer-quotes`,
        {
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
    } catch {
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
  const gated = capability !== 'allowed' && !pending && !receipt && !storageError;
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.page}
    >
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title} accessibilityRole="header">
        Send to wallet
      </Text>
      {!!storageError && (
        <View style={styles.errorBanner} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.error}>{storageError}</Text>
        </View>
      )}
      {!!error && (
        <View style={styles.errorBanner} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.error} testID="send-error">
            {error}
          </Text>
        </View>
      )}
      {!ready && (
        <Text style={styles.body} accessibilityLiveRegion="polite">
          Loading recovery state…
        </Text>
      )}
      {ready && gated && (
        <View style={styles.gatedCard} testID="send-not-available">
          <Text style={styles.cardTitle}>Send money is not available</Text>
          <Text style={styles.body}>
            {capability === 'loading'
              ? 'Checking whether sending money is enabled for this agent…'
              : 'Sending money is not enabled for this agent right now. Nothing has been sent.'}
          </Text>
        </View>
      )}
      {ready && !gated && !storageError && !receipt && (
        <>
          {pending && (
            <View style={styles.pendingBanner} accessibilityLiveRegion="polite">
              <Text style={styles.body} testID="pending-notice">
                A transfer needs recovery. Check its status before retrying a restored
                confirmation. Do not send it again as a new transfer.
              </Text>
            </View>
          )}
          {!pending && (
            <>
              <Input
                label="Recipient phone or receiving number"
                accessibilityLabel="Recipient phone or receiving number"
                testID="recipient-number"
                keyboardType="phone-pad"
                autoComplete="tel"
                returnKeyType="done"
                onSubmitEditing={toPressHandler(verify)}
                value={identifier}
                onChangeText={(v) => {
                  setIdentifier(v);
                  setSelectedSaved(null);
                  setRecipient(null);
                  setQuote(null);
                }}
              />
              <Button label="Verify recipient" onPress={toPressHandler(verify)} loading={busy} />
              {beneficiaries
                .filter((b) => b.isActive && b.receivingNumber)
                .map((b) => (
                  <Button
                    key={b.id}
                    label={`Saved: ${b.nickname}`}
                    accessibilityState={{ selected: selectedSaved?.id === b.id }}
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
            <View style={styles.verifiedCard} testID="recipient-verified">
              <Text style={styles.verifiedLabel}>Recipient (verified)</Text>
              <Text style={styles.verifiedName} testID="recipient-name">
                {recipient.display} · {recipient.ownerType} · {maskNumber(recipient.receivingNumber)}
              </Text>
            </View>
          )}
          {recipient && !pending && (
            <>
              <Button
                label="Save recipient"
                variant="outline"
                onPress={toPressHandler(saveRecipient)}
                loading={busy}
              />
              <Input
                label="Amount to send"
                accessibilityLabel="Amount to send in naira"
                prefix="₦"
                testID="send-amount"
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={toPressHandler(getQuote)}
                value={amount}
                onChangeText={(v) => {
                  setAmount(v);
                  setQuote(null);
                }}
              />
              <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Quick amounts">
                {['1000', '5000', '10000'].map((chip, chipIndex, chips) => {
                  const selected = amount === chip;
                  const anySelected = chips.includes(amount);
                  return (
                    <Pressable
                      key={chip}
                      ref={(el: unknown) => { chipRefs.current[chipIndex] = el as { focus?: () => void } | null; }}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, checked: selected }}
                      aria-checked={selected}
                      tabIndex={Platform.OS === 'web' ? (selected || (!anySelected && chipIndex === 0) ? 0 : -1) : undefined}
                      {...({
                        // WAI-ARIA radio pattern (web), mirroring Support: Space selects,
                        // arrows move focus AND selection. RN Web Pressable does not
                        // Space-activate role="radio" (reproduced in actual-app verification).
                        onKeyDown: (event: unknown) => {
                          const e = event as { key?: string; nativeEvent?: { key?: string }; preventDefault?: () => void };
                          const key = e.key ?? e.nativeEvent?.key;
                          if (!key) return;
                          let next: number | null = null;
                          if (key === ' ' || key === 'Spacebar') next = chipIndex;
                          else if (key === 'ArrowRight' || key === 'ArrowDown') next = (chipIndex + 1) % chips.length;
                          else if (key === 'ArrowLeft' || key === 'ArrowUp') next = (chipIndex - 1 + chips.length) % chips.length;
                          else if (key === 'Home') next = 0;
                          else if (key === 'End') next = chips.length - 1;
                          if (next === null) return;
                          e.preventDefault?.();
                          setAmount(chips[next]);
                          setQuote(null);
                          if (next !== chipIndex) chipRefs.current[next]?.focus?.();
                        },
                      } as Record<string, unknown>)}
                      accessibilityLabel={`₦${Number(chip).toLocaleString('en-NG')}`}
                      testID={`send-amount-chip-${chip}`}
                      onPress={() => {
                        setAmount(chip);
                        setQuote(null);
                      }}
                      style={({ pressed }) => [
                        styles.chip,
                        selected && styles.chipSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.chipText}>
                        ₦{Number(chip).toLocaleString('en-NG')}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Button label="Review fees" onPress={toPressHandler(getQuote)} loading={busy} />
            </>
          )}
          {quote && (
            <View style={styles.summary} testID="quote-summary">
              <Text style={styles.cardTitle} accessibilityRole="header">
                Review transfer
              </Text>
              <Text style={styles.summaryRow}>Amount: {money(quote.amountMinor)}</Text>
              <Text style={styles.summaryRow}>Fee: {money(quote.feeMinor)}</Text>
              <Text style={styles.summaryRow}>VAT: {money(quote.vatMinor)}</Text>
              <View style={styles.totalRow}>
                <Text style={styles.totalText}>Total debit: {money(quote.totalDebitMinor)}</Text>
              </View>
              <View style={styles.directionRow}>
                <Text style={styles.body}>Direction</Text>
                <View style={styles.directionPill}>
                  <Text style={styles.directionText}>Out of wallet (Send)</Text>
                </View>
              </View>
              <Text style={styles.body}>
                Quote expires: {new Date(quote.expiresAt).toLocaleString()}
              </Text>
              <Input
                label="Transaction PIN"
                accessibilityLabel="Transaction PIN"
                testID="send-pin"
                secureTextEntry
                keyboardType="number-pad"
                maxLength={12}
                returnKeyType="done"
                onSubmitEditing={toPressHandler(confirm)}
                value={pin}
                onChangeText={setPin}
              />
              <Button
                label={pending ? 'Retry same confirmation' : 'Confirm transfer'}
                onPress={toPressHandler(confirm)}
                disabled={!canRetry}
                loading={busy}
              />
            </View>
          )}
          {pending && (
            <Button
              label="Check transfer status"
              variant="outline"
              onPress={toPressHandler(check)}
              loading={busy}
            />
          )}
        </>
      )}
      {receipt && quote && (
        <View style={styles.summary} testID="transfer-receipt">
          <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">
            Transfer completed
          </Text>
          <Text style={styles.summaryRow}>Recipient: {recipient?.display}</Text>
          <Text style={styles.summaryRow}>Amount: {money(quote.amountMinor)}</Text>
          <Text style={styles.summaryRow}>Fee: {money(quote.feeMinor)}</Text>
          <Text style={styles.summaryRow}>VAT: {money(quote.vatMinor)}</Text>
          <View style={styles.totalRow}>
            <Text style={styles.totalText}>Total debit: {money(quote.totalDebitMinor)}</Text>
          </View>
          <Text style={styles.summaryRow} selectable>
            Reference: {receipt.paymentReference ?? receipt.id}
          </Text>
          <Button
            label="Transaction history"
            variant="outline"
            onPress={() => navigation.navigate('Transactions')}
          />
          {pending && (
            <Button
              label="Check transfer status"
              variant="outline"
              onPress={toPressHandler(check)}
              loading={busy}
            />
          )}
          {!pending && <Button label="Make another transfer" onPress={reset} />}
        </View>
      )}
    </ScrollView>
    </KeyboardAvoidingView>
  );
};
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: brand.surface.page },
  container: { padding: theme.spacing.xl, gap: theme.spacing.md, backgroundColor: brand.surface.page },
  title: { fontSize: theme.typography.sizes.xl, fontWeight: theme.typography.weights.bold, color: brand.ink.strong },
  cardTitle: { fontSize: theme.typography.sizes.base, fontWeight: theme.typography.weights.bold, color: brand.ink.strong },
  body: { fontSize: theme.typography.sizes.sm, color: brand.ink.body, lineHeight: 20 },
  errorBanner: { backgroundColor: theme.colors.feedback.errorLight, borderRadius: theme.radius.lg, padding: theme.spacing.md },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm, fontWeight: theme.typography.weights.medium, lineHeight: 20 },
  pendingBanner: { backgroundColor: brand.wash.cream, borderRadius: theme.radius.lg, padding: theme.spacing.md },
  gatedCard: { backgroundColor: brand.wash.cream, borderRadius: theme.radius.lg, padding: theme.spacing.lg, gap: theme.spacing.sm },
  verifiedCard: { backgroundColor: brand.wash.mint, borderRadius: theme.radius.lg, padding: theme.spacing.lg, gap: theme.spacing.xs },
  verifiedLabel: { fontSize: theme.typography.sizes.sm, fontWeight: theme.typography.weights.semibold, color: brand.green.dark },
  verifiedName: { fontSize: theme.typography.sizes.base, fontWeight: theme.typography.weights.bold, color: brand.ink.strong },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.lg,
    backgroundColor: brand.surface.page,
  },
  chipSelected: { backgroundColor: brand.wash.cream, borderColor: brand.alert.amberInk },
  chipText: { fontSize: theme.typography.sizes.sm, fontWeight: theme.typography.weights.semibold, color: brand.ink.strong },
  pressed: { opacity: 0.75 },
  summary: { gap: theme.spacing.sm, padding: theme.spacing.lg, backgroundColor: brand.wash.mint, borderRadius: theme.radius.lg },
  summaryRow: { fontSize: theme.typography.sizes.sm, color: brand.ink.body },
  totalRow: { backgroundColor: brand.wash.cream, borderRadius: theme.radius.md, padding: theme.spacing.md },
  totalText: { fontSize: theme.typography.sizes.base, fontWeight: theme.typography.weights.bold, color: brand.ink.strong },
  directionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: theme.spacing.sm },
  directionPill: { backgroundColor: brand.wash.peach, borderRadius: theme.radius.pill, paddingVertical: 4, paddingHorizontal: theme.spacing.md },
  directionText: { fontSize: theme.typography.sizes.xs, fontWeight: theme.typography.weights.semibold, color: brand.ink.body },
});
