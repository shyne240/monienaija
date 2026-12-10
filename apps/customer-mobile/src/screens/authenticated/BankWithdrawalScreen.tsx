import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { AmountInput } from '../../components/AmountInput';
import { Card } from '../../components/Card';
import { ApiClient, ApiError } from '../../services/api-client';
import {
  BankWithdrawalApi,
  type BankBeneficiary,
  type InitiateBankWithdrawalResult,
} from '../../services/bank-withdrawal';
import {
  clearPendingBankWithdrawalIntent,
  hasStalePendingBankWithdrawal,
  isStaleIntent,
  loadPendingBankWithdrawalIntent,
  loadStalePendingBankWithdrawalIntent,
  matchesPendingIntent,
  savePendingBankWithdrawalIntent,
} from '../../services/pending-bank-withdrawal';
import {
  BankTransferPricingApi,
  type BankTransferPricing,
} from '../../services/bank-transfer-pricing';
import { formatMinor } from '../../services/presentation';
import { RootStackParamList } from '../../navigation/types';
import { BankTransferAddBeneficiarySheet } from './BankTransferAddBeneficiarySheet';
import { BankWithdrawalApi as BankBeneficiaryApi } from '../../services/bank-withdrawal';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'BankWithdrawal'>;

interface WalletSummary {
  id: string;
  currency: string;
  status: string;
  balanceMinor: string | number;
}

function minor(value: string): string | null {
  const match = /^(\d{1,15})(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return null;
  const result = `${match[1]}${(match[2] ?? '').padEnd(2, '0')}`.replace(/^0+/, '') || '0';
  return result === '0' ? null : result;
}

/**
 * Complete bank-withdrawal journey: directory → enquiry → beneficiary → amount → pricing → PIN → submit.
 * The idempotency key is durably persisted via SecureStorage so process kill / lost response never
 * mints a fresh key for the same logical attempt. Pricing is server-authoritative (bank-transfer-preview).
 */
export const BankWithdrawalScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  const [wallets, setWallets] = useState<WalletSummary[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<BankBeneficiary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [amountStr, setAmountStr] = useState('');
  const [amountMinor, setAmountMinor] = useState(0);
  const [authorizedAmount, setAuthorizedAmount] = useState('0');
  const [pin, setPin] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<InitiateBankWithdrawalResult | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [pricing, setPricing] = useState<BankTransferPricing | null>(null);
  const [pricingBusy, setPricingBusy] = useState(false);

  const [idempotencyKey, setIdempotencyKey] = useState<string>(
    () => `bank-withdrawal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const [staleIntent, setStaleIntent] = useState<
    import('../../services/pending-bank-withdrawal').PendingBankWithdrawalIntent | null
  >(null);
  const [restoredIntent, setRestoredIntent] = useState<
    import('../../services/pending-bank-withdrawal').PendingBankWithdrawalIntent | null
  >(null);

  // Restore durable pending intent on mount — verifies owner switching & session replacement
  const customerIdForRecovery = useMemo(() => {
    try {
      const raw = (
        ApiClient as unknown as { getCustomerId?: () => string | null }
      ).getCustomerId?.() as unknown;
      return typeof raw === 'string' ? raw : 'customer-recovery';
    } catch {
      return 'customer-recovery';
    }
  }, []);

  // Authoritative server check: verify the exact outstanding intent via its immutable idempotency identity.
  // Uses the durable commitment lookup — not a paginated history heuristic that could mistake an
  // incomplete page for terminal confirmation. Failed/incomplete/ambiguous lookup fails closed.
  const isExactPendingUnresolvedOnServer = useCallback(
    async (idempotencyKey: string): Promise<boolean> => {
      try {
        const res = await ApiClient.get<{ state: string }>(
          `/customers/me/withdrawal-commitments/by-idempotency/${encodeURIComponent(idempotencyKey)}`,
        );
        // RESERVED is the server's unresolved state (maps to PENDING in history); SETTLED/RELEASED are terminal.
        return res?.state === 'RESERVED';
      } catch (e: unknown) {
        const status = (e as { status?: number })?.status;
        if (status === 404) return false; // No commitment ever created for this key — no duplicate risk, safe to proceed.
        return true; // Fail closed on network/500/401/etc — must not discard recoverable identity.
      }
    },
    [],
  );

  const handleClearStale = useCallback(async () => {
    setError('');
    // Guard: Clear must not discard the only recoverable identity of an unresolved operation.
    // Verify the exact intent's authoritative state via idempotency identity.
    const anchor = staleIntent ?? restoredIntent;
    if (anchor) {
      const unresolved = await isExactPendingUnresolvedOnServer(anchor.idempotencyKey);
      if (unresolved) {
        setError(
          'This withdrawal is still pending confirmation on the server. Check history or transfer status before clearing. Nothing was discarded.',
        );
        return;
      }
    }
    try {
      await clearPendingBankWithdrawalIntent(customerIdForRecovery);
    } catch {}
    setStaleIntent(null);
    setRestoredIntent(null);
    setError('');
  }, [customerIdForRecovery, staleIntent, restoredIntent, isExactPendingUnresolvedOnServer]);

  useEffect(() => {
    void (async () => {
      try {
        const pending = await loadPendingBankWithdrawalIntent(customerIdForRecovery);
        if (pending) {
          setIdempotencyKey(pending.idempotencyKey);
          setRestoredIntent(pending);
          if (isStaleIntent(pending)) setStaleIntent(pending);
        }
      } catch (e) {
        console.warn('Pending bank-withdrawal load failed', e);
      }
    })();
  }, [customerIdForRecovery]);

  const load = useCallback(async () => {
    setError('');
    try {
      const [walletResult, beneficiaryResult] = await Promise.allSettled([
        ApiClient.get<WalletSummary[]>('/customers/me/wallets'),
        BankWithdrawalApi.listBankBeneficiaries(),
      ]);
      setWallets(walletResult.status === 'fulfilled' ? walletResult.value : []);
      setBeneficiaries(beneficiaryResult.status === 'fulfilled' ? beneficiaryResult.value : []);
      if (walletResult.status === 'rejected' && beneficiaryResult.status === 'rejected') {
        setError(
          'Bank withdrawal information is temporarily unavailable. Nothing has changed on your account.',
        );
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const primaryWallet = useMemo(
    () => wallets.find((w) => w.currency === 'NGN' && w.status === 'ACTIVE') ?? null,
    [wallets],
  );
  const selected = useMemo(
    () => beneficiaries.find((b) => b.id === selectedId) ?? null,
    [beneficiaries, selectedId],
  );
  const balanceMinor = primaryWallet ? Number(primaryWallet.balanceMinor) : NaN;
  const overBalance = Number.isFinite(balanceMinor) && amountMinor > balanceMinor;

  useEffect(() => {
    const parsed = minor(amountStr);
    if (!parsed || !selected || !primaryWallet) {
      setPricing(null);
      return;
    }
    setPricingBusy(true);
    BankTransferPricingApi.preview({
      beneficiaryId: selected.id,
      amountMinor: parsed,
      walletId: primaryWallet.id,
    })
      .then(setPricing)
      .catch(() => setPricing(null))
      .finally(() => setPricingBusy(false));
  }, [amountStr, selected, primaryWallet]);

  const reset = () => {
    setResult(null);
    setSelectedId(null);
    setAmountStr('');
    setAmountMinor(0);
    setAuthorizedAmount('0');
    setPin('');
    setError('');
    setIdempotencyKey(`bank-withdrawal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  };

  const submit = async () => {
    if (busy) return;
    if (!primaryWallet) {
      setError('No active NGN wallet is available.');
      return;
    }
    if (!selected) {
      setError('Select the bank account to withdraw to.');
      return;
    }
    const parsed = minor(amountStr);
    if (!parsed) {
      setError('Enter an amount greater than zero, with at most two decimal places.');
      return;
    }
    if (overBalance) {
      setError('That is more than your available balance.');
      return;
    }
    if (!/^\d{4,12}$/.test(pin)) {
      setError('Enter your transaction PIN (4 to 12 digits).');
      return;
    }

    // Recovery safeguard: stale/unresolved intent must not be silently overwritten by a different logical withdrawal.
    // Different params => check authoritative server state; if unresolved, block and keep recoverable identity.
    let effectiveIdempotencyKey = idempotencyKey;
    let effectiveCreatedAt =
      restoredIntent?.createdAt ?? (staleIntent ? staleIntent.createdAt : null);
    if (staleIntent || restoredIntent) {
      const anchor = staleIntent ?? restoredIntent!;
      const candidate = {
        walletAccountId: primaryWallet.id,
        beneficiaryId: selected.id,
        amountMinor: parsed,
        currency: 'NGN' as const,
      };
      let matches = true;
      try {
        matches = matchesPendingIntent(anchor, candidate);
      } catch {}
      if (!matches) {
        // Different logical attempt — must not destroy the recoverable identity of the earlier unresolved withdrawal.
        const unresolved = await isExactPendingUnresolvedOnServer(anchor.idempotencyKey);
        if (unresolved) {
          setError(
            'A previous withdrawal is still pending confirmation. Check your history or transfer status before starting a new one. Nothing was sent.',
          );
          return;
        }
        // Server confirms prior is terminal (no PENDING) — safe to mint a fresh identity for the distinct attempt.
        effectiveIdempotencyKey = `bank-withdrawal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        effectiveCreatedAt = new Date().toISOString();
        setIdempotencyKey(effectiveIdempotencyKey);
      } else {
        // Same logical params — reuse existing recoverable identity for safe replay.
        effectiveIdempotencyKey = anchor.idempotencyKey;
        effectiveCreatedAt = anchor.createdAt;
        setIdempotencyKey(effectiveIdempotencyKey);
      }
    } else {
      effectiveCreatedAt = new Date().toISOString();
    }
    setBusy(true);
    setError('');
    const pinSnapshot = pin;
    setPin('');
    // Durable persistence is mandatory: if the idempotency key cannot be persisted, block submission — otherwise process termination could lose recovery identity and cause duplicate debit.
    try {
      await savePendingBankWithdrawalIntent({
        customerId: customerIdForRecovery,
        walletAccountId: primaryWallet.id,
        beneficiaryId: selected.id,
        amountMinor: parsed,
        currency: 'NGN',
        idempotencyKey: effectiveIdempotencyKey,
        createdAt: effectiveCreatedAt ?? new Date().toISOString(),
      });
    } catch (e) {
      setError(
        'Could not save recovery information. Please check storage permissions and try again. Nothing was sent.',
      );
      setBusy(false);
      return;
    }
    try {
      const initiated = await BankWithdrawalApi.initiate(
        {
          walletAccountId: primaryWallet.id,
          beneficiaryId: selected.id,
          amountMinor: parsed,
          pin: pinSnapshot,
        },
        effectiveIdempotencyKey,
      );
      setAuthorizedAmount(parsed);
      setResult(initiated);
      // Definitive outcome — clear durable
      try {
        await clearPendingBankWithdrawalIntent(customerIdForRecovery);
      } catch {}
      // Also clear on replayed (same logical attempt)
      if (initiated.replayed) {
        try {
          await clearPendingBankWithdrawalIntent(customerIdForRecovery);
        } catch {}
      }
    } catch (error: unknown) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 401 || status === 403) {
        setError('Your session or PIN was rejected. Nothing was withdrawn.');
      } else if (status === 503) {
        setError(
          'Bank transfers are not available right now. Nothing was sent and nothing was reserved.',
        );
      } else if (status === 409 || status === 400) {
        setError(
          error instanceof ApiError && error.message
            ? error.message
            : 'This withdrawal could not be completed. Nothing was sent.',
        );
      } else {
        setError(
          'We could not confirm the outcome of this withdrawal. Do not submit it again; check your history or contact support.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <View style={styles.loading} accessibilityRole="progressbar">
        <Text style={styles.loadingText}>Loading your bank accounts…</Text>
      </View>
    );
  }

  if (result) {
    const trackable = !!result.operationReference;
    const headline =
      result.state === 'RESERVED'
        ? 'Withdrawal authorised'
        : result.state === 'SETTLED'
          ? 'Withdrawal settled'
          : 'Withdrawal released';
    const body =
      result.state === 'RESERVED'
        ? // RESERVED means the amount is reserved and the dispatch is queued. It does not mean
          // the bank has paid — only the bank saying so does, and this screen never claims it.
          'Your funds are reserved. The bank has not confirmed payment yet; you will be able to track this transfer once it enters the bank network.'
        : result.state === 'SETTLED'
          ? 'This withdrawal has been settled on the strength of an independently verified provider outcome.'
          : 'The reservation for this withdrawal was released and the funds returned to your wallet.';
    return (
      <View style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content}>
          <Card variant="flat" style={styles.resultCard}>
            <Text style={styles.eyebrow}>Bank withdrawal</Text>
            <Text style={styles.title} testID="bank-withdrawal-success">
              {headline}
            </Text>
            <Text style={styles.body}>{body}</Text>
            {result.replayed && (
              <Text style={styles.hint}>
                This is a record of your earlier submission, not a new one.
              </Text>
            )}
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Amount</Text>
              <Text style={styles.rowValue}>{formatMinor(authorizedAmount)}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Reference</Text>
              <Text style={styles.rowValue} selectable>
                {result.operationReference ?? result.commitmentId}
              </Text>
            </View>
          </Card>
          {trackable ? (
            <Button
              label="Track this transfer"
              onPress={() =>
                navigation.navigate('TransferStatus', {
                  operationReference: result.operationReference as string,
                })
              }
            />
          ) : (
            <Text style={styles.hint}>
              This withdrawal is registered but has no bank dispatch reference yet. Check your
              transaction history before making another withdrawal.
            </Text>
          )}
          <Button label="Done" variant="outline" onPress={() => navigation.navigate('Home')} />
          <Button label="Make another withdrawal" variant="outline" onPress={reset} />
        </ScrollView>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.eyebrow}>Withdraw</Text>
          <Text style={styles.title}>To your bank account</Text>
          <Text style={styles.body}>
            Move money from your MonieNaija wallet to a verified bank account.
          </Text>
        </View>

        {!!staleIntent && (
          <Card variant="flat" testID="stale-recovery-banner" style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Unconfirmed withdrawal</Text>
            <Text style={styles.body}>
              Amount {formatMinor(staleIntent.amountMinor)} from{' '}
              {new Date(staleIntent.createdAt).toLocaleDateString()}. It may still be processing.
            </Text>
            <Button
              label="Resume with same details"
              onPress={() => {
                setSelectedId(staleIntent.beneficiaryId);
                setAmountStr((Number(staleIntent.amountMinor) / 100).toString());
              }}
              testID="stale-resume"
            />
            <Button
              label="View history to confirm"
              onPress={() => navigation.navigate('TransactionHistory' as never)}
              testID="stale-history"
              variant="outline"
            />
            <Button
              label="Clear after confirming resolved"
              onPress={handleClearStale}
              testID="stale-clear"
              variant="outline"
            />
          </Card>
        )}
        {!!error && (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {beneficiaries.length === 0 ? (
          <Card variant="flat" style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No bank account yet</Text>
            <Text style={styles.body}>
              Add a bank account below — it will be verified with the bank first.
            </Text>
            <Button
              label={showAdd ? 'Close' : 'Add bank account'}
              onPress={() => setShowAdd((v) => !v)}
              testID="toggle-add-beneficiary"
            />
            {showAdd && (
              <BankTransferAddBeneficiarySheet
                walletId={primaryWallet?.id}
                onCreated={async () => {
                  setShowAdd(false);
                  void load();
                }}
                onCancel={() => setShowAdd(false)}
                create={(input) =>
                  ApiClient.post('/customers/me/beneficiaries/bank-accounts', input)
                }
              />
            )}
          </Card>
        ) : (
          <>
            <Text style={styles.sectionLabel}>Destination</Text>
            {beneficiaries.map((b) => {
              const active = b.id === selectedId;
              return (
                <TouchableOpacity
                  key={b.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  testID={`beneficiary-${b.id}`}
                  onPress={() => setSelectedId(b.id)}
                  style={[styles.beneficiaryRow, active && styles.beneficiaryRowActive]}
                >
                  <Text style={styles.beneficiaryName}>{b.nickname ?? b.displayName}</Text>
                  <Text style={styles.beneficiaryDetail}>
                    {b.bankCode ? `${b.bankCode} · ` : ''}
                    {(b.receivingNumber ?? '').replace(/.(?=.{4})/g, '•')}
                    {b.destinationName ? ` · ${b.destinationName}` : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}

            <AmountInput
              inputTestID="bank-amount"
              error={overBalance ? 'Insufficient funds' : undefined}
              label="Amount to withdraw (NGN)"
              value={amountStr}
              onChangeValue={(str, minorValue) => {
                setAmountStr(str);
                setAmountMinor(minorValue > 0 ? minorValue : 0);
                if (error) setError('');
              }}
            />

            {showAdd && (
              <BankTransferAddBeneficiarySheet
                walletId={primaryWallet?.id}
                onCreated={async () => {
                  setShowAdd(false);
                  void load();
                }}
                onCancel={() => setShowAdd(false)}
                create={(input) =>
                  ApiClient.post('/customers/me/beneficiaries/bank-accounts', input)
                }
              />
            )}
            {pricing && (
              <Card variant="flat" style={styles.emptyCard} testID="pricing-preview">
                <Text style={styles.sectionLabel}>Fees</Text>
                <Text>
                  Fee: {formatMinor(pricing.feeMinor)} · VAT: {formatMinor(pricing.vatMinor)} ·
                  Total: {formatMinor(pricing.totalDebitMinor)}
                </Text>
                <Text style={styles.hint}>Source: {pricing.pricingSource}</Text>
              </Card>
            )}
            {pricingBusy && <Text style={styles.hint}>Loading pricing…</Text>}

            <Text style={styles.sectionLabel}>Transaction PIN</Text>
            <TextInput
              testID="bank-pin"
              style={styles.pinInput}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={12}
              placeholder="4 to 12 digits"
              value={pin}
              onChangeText={setPin}
            />

            <Button
              testID="bank-submit"
              label="Authorise withdrawal"
              onPress={submit}
              loading={busy}
              disabled={!primaryWallet || !selected || busy}
            />
            <Text style={styles.hint}>
              Nothing leaves your wallet until you authorise with your PIN. If the bank cannot
              confirm, your money stays reserved — it is never lost silently.
            </Text>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.neutral.white },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { color: theme.colors.neutral.slate },
  content: { padding: theme.spacing.lg, gap: theme.spacing.md },
  eyebrow: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  title: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  body: { color: theme.colors.neutral.slate },
  sectionLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 10,
    padding: theme.spacing.md,
  },
  errorText: { color: theme.colors.feedback.error },
  emptyCard: { gap: theme.spacing.sm },
  emptyTitle: { fontWeight: theme.typography.weights.bold, color: theme.colors.board.ink },
  beneficiaryRow: {
    borderWidth: 1,
    borderColor: theme.colors.surface.hairline,
    borderRadius: 12,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surface.white,
    gap: 2,
  },
  beneficiaryRowActive: {
    borderColor: theme.colors.board.green,
    borderWidth: 2,
    backgroundColor: theme.colors.board.mintChip,
  },
  beneficiaryName: { fontWeight: theme.typography.weights.bold },
  beneficiaryDetail: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  pinInput: {
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: 12,
    fontSize: theme.typography.sizes.base,
    letterSpacing: 4,
    color: theme.colors.board.ink,
    backgroundColor: theme.colors.surface.white,
  },
  resultCard: { gap: theme.spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.md },
  rowLabel: { color: theme.colors.neutral.slate },
  rowValue: { fontWeight: theme.typography.weights.bold, flexShrink: 1 },
  hint: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
});
