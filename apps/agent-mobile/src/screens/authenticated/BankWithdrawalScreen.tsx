import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';

const { brand } = theme;
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { AmountInput } from '../../components/AmountInput';
import { Input } from '../../components/Input';
import { statusWord } from '../../components/Kit';
import { ApiError } from '../../services/api-client';
import { AgentBankWithdrawalApi, type AgentBankBeneficiary } from '../../services/bank-withdrawal';
import { BankPicker } from '../../components/BankPicker';
import { BankDirectoryApi, type BankDirectoryEntry } from '../../services/bank-directory';
import {
  AgentBankTransferPricingApi,
  type BankTransferPricing,
} from '../../services/bank-transfer-pricing';
import {
  clearPendingAgentBankWithdrawalIntent,
  isStaleAgentIntent,
  loadPendingAgentBankWithdrawalIntent,
  matchesPendingAgentBankIntent,
  savePendingAgentBankWithdrawalIntent,
  type PendingAgentBankWithdrawalIntent,
} from '../../services/pending-bank-withdrawal';
import { ApiClient } from '../../services/api-client';
import { isSessionExpiryError } from '../../utils/session-expiry';
import { getAgentCapabilities, getAgentFinancialPosition } from '../../services/agent-api';
import { formatMinor } from '../../utils/presentation';
import type { RootStackParamList } from '../../navigation/types';
import { toPressHandler } from '../../utils/press-handler';

type Nav = NativeStackNavigationProp<RootStackParamList, 'BankWithdrawal'>;

function minor(value: string): string | null {
  const match = /^(\d{1,15})(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return null;
  const result = `${match[1]}${(match[2] ?? '').padEnd(2, '0')}`.replace(/^0+/, '') || '0';
  return result === '0' ? null : result;
}

export const AgentBankWithdrawalScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const [beneficiaries, setBeneficiaries] = useState<AgentBankBeneficiary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [amountStr, setAmountStr] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // A088: expiry blocks authorization; the saved intent keeps the original key.
  const [sessionExpired, setSessionExpired] = useState(false);
  // A succeeded withdrawal whose saved attempt could not be cleared: not a failure, but not silent.
  const [cleanupWarning, setCleanupWarning] = useState('');
  const [pricing, setPricing] = useState<BankTransferPricing | null>(null);
  const [pricingBusy, setPricingBusy] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [bankCode, setBankCode] = useState('');
  const [banks, setBanks] = useState<BankDirectoryEntry[]>([]);
  const [banksFailed, setBanksFailed] = useState(false);
  const loadBanks = useCallback(() => {
    setBanksFailed(false);
    BankDirectoryApi.list().then(setBanks, () => setBanksFailed(true));
  }, []);
  useEffect(loadBanks, [loadBanks]);
  const bankName = (code?: string | null): string =>
    banks.find((bank) => bank.bankCode === code)?.bankName ?? 'Bank';
  const [accountNumber, setAccountNumber] = useState('');
  const [nickname, setNickname] = useState('');
  const [enquiry, setEnquiry] = useState<{
    outcome: string;
    accountName?: string;
    bankCode: string;
    accountNumber: string;
  } | null>(null);
  const [result, setResult] = useState<{
    commitmentId: string;
    operationReference: string | null;
    state: string;
    replayed?: boolean;
  } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => `agent-bank-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const [walletId, setWalletId] = useState<string | undefined>(undefined);
  const [staleIntent, setStaleIntent] = useState<PendingAgentBankWithdrawalIntent | null>(null);
  const [restoredIntent, setRestoredIntent] = useState<PendingAgentBankWithdrawalIntent | null>(
    null,
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [pricingError, setPricingError] = useState(false);
  // N3 fail-closed gate for a NEW withdrawal. Recovery banner/clear stays reachable below.
  const [capability, setCapability] = useState<'loading' | 'allowed' | 'denied'>('loading');
  const destinationRefs = useRef<Array<{ focus?: () => void } | null>>([]);
  /**
   * WAI-ARIA radio pattern for destination accounts (web), mirroring Support: Tab lands
   * on the checked radio (or the first), arrows move focus AND selection together,
   * Home/End jump, Space selects. RN Web Pressable does not Space-activate
   * role="radio" on its own (reproduced in actual-app verification). Inert on native.
   */
  const destinationKeyDown = (index: number) => (event: unknown) => {
    const e = event as {
      key?: string;
      nativeEvent?: { key?: string };
      preventDefault?: () => void;
    };
    const key = e.key ?? e.nativeEvent?.key;
    if (!key || beneficiaries.length === 0) return;
    let next: number | null = null;
    if (key === ' ' || key === 'Spacebar') next = index;
    else if (key === 'ArrowRight' || key === 'ArrowDown') next = (index + 1) % beneficiaries.length;
    else if (key === 'ArrowLeft' || key === 'ArrowUp')
      next = (index - 1 + beneficiaries.length) % beneficiaries.length;
    else if (key === 'Home') next = 0;
    else if (key === 'End') next = beneficiaries.length - 1;
    if (next === null) return;
    e.preventDefault?.();
    setSelectedId(beneficiaries[next].id);
    if (next !== index) destinationRefs.current[next]?.focus?.();
  };
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const caps = await getAgentCapabilities();
        if (alive)
          setCapability(
            caps.evaluations.find((e) => e.canonicalService === 'EXTERNAL_BANK_TRANSFER')
              ?.allowed === true
              ? 'allowed'
              : 'denied',
          );
      } catch {
        if (alive) setCapability('denied');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(async () => {
    setError('');
    setLoadFailed(false);
    try {
      // The operating wallet comes from the authoritative V1 read surface
      // (GET /agents/me/financial-position, same source FundingAccountScreen uses).
      // There is no /agents/me/wallets endpoint; the server re-validates wallet
      // ownership for every banking call, so this id is only a locator hint.
      const [bens, position] = await Promise.all([
        AgentBankWithdrawalApi.listBankBeneficiaries(),
        (async () => {
          try {
            return await getAgentFinancialPosition();
          } catch {
            return null;
          }
        })(),
      ]);
      setBeneficiaries(bens);
      if (position?.walletExists && position.walletId) setWalletId(position.walletId);
    } catch (e) {
      setLoadFailed(true);
      setError(e instanceof Error ? e.message : 'We could not load this. Try again.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const isExactPendingUnresolvedOnServer = useCallback(
    async (idempotencyKey: string): Promise<boolean> => {
      try {
        const res = await ApiClient.get<{ state?: string } | null>(
          `/agents/me/banking/bank-transfers/by-idempotency/${encodeURIComponent(idempotencyKey)}`,
        );
        // Fail closed: only an explicit RESERVED counts as "still unresolved on the server".
        return res?.state === 'RESERVED';
      } catch (e: unknown) {
        const status = (e as { status?: number })?.status;
        if (status === 404) return false;
        return true;
      }
    },
    [],
  );

  const handleClearStale = useCallback(async () => {
    setError('');
    const anchor = staleIntent ?? restoredIntent;
    if (anchor) {
      const unresolved = await isExactPendingUnresolvedOnServer(anchor.idempotencyKey);
      if (unresolved) {
        setError(
          'The bank has not confirmed this one yet, so it stays here. Look in History again later.',
        );
        return;
      }
    }
    try {
      await clearPendingAgentBankWithdrawalIntent('agent');
    } catch {
      // The record is still on disk. Say so instead of reporting a clean discard, otherwise the
      // next withdrawal silently reuses an intent the Agent believes was thrown away.
      setError('We could not clear it. Try again before you send another.');
      return;
    }
    setStaleIntent(null);
    setRestoredIntent(null);
    setError('');
  }, [staleIntent, restoredIntent, isExactPendingUnresolvedOnServer]);

  useEffect(() => {
    void (async () => {
      try {
        const pending = await loadPendingAgentBankWithdrawalIntent('agent');
        if (pending) {
          setIdempotencyKey(pending.idempotencyKey);
          setRestoredIntent(pending);
          if (isStaleAgentIntent(pending)) setStaleIntent(pending);
        }
      } catch {
        // Unreadable recovery state is NOT "no previous attempt". Refuse to imply a clean slate.
        setError('We could not check your last transfer. Look in History before you send again.');
      }
    })();
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const selected = useMemo(
    () => beneficiaries.find((b) => b.id === selectedId) ?? null,
    [beneficiaries, selectedId],
  );

  useEffect(() => {
    const parsed = minor(amountStr);
    if (!parsed || !selected) {
      setPricing(null);
      setPricingError(false);
      return;
    }
    setPricingBusy(true);
    setPricingError(false);
    let alive = true;
    AgentBankTransferPricingApi.preview({
      beneficiaryId: selected.id,
      amountMinor: parsed,
      walletId,
    })
      .then((next) => {
        if (alive) setPricing(next);
      })
      .catch(() => {
        if (alive) {
          setPricing(null);
          setPricingError(true);
        }
      })
      .finally(() => {
        if (alive) setPricingBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [amountStr, selected, walletId]);

  const enquire = async () => {
    setError('');
    setEnquiry(null);
    if (!bankCode.trim() || !/^\d{10}$/.test(accountNumber.trim())) {
      setError('Choose a bank and enter the 10-digit account number.');
      return;
    }
    setBusy(true);
    try {
      const r = await BankDirectoryApi.enquire({
        bankCode: bankCode.trim().toUpperCase(),
        accountNumber: accountNumber.trim(),
        walletId,
      });
      setEnquiry(r as unknown as typeof enquiry);
      if (r.outcome === 'NOT_FOUND') setError('Account not found.');
      if (r.outcome === 'UNAVAILABLE') setError('We could not check the account. Try again.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not check the account. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const saveBeneficiary = async () => {
    if (!enquiry || enquiry.outcome !== 'RESOLVED') {
      setError('Check the account first.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await AgentBankWithdrawalApi.createBankBeneficiary({
        bankCode: enquiry.bankCode,
        accountNumber: enquiry.accountNumber,
        nickname: nickname.trim() || undefined,
        walletId,
      });
      setShowAdd(false);
      setBankCode('');
      setAccountNumber('');
      setNickname('');
      setEnquiry(null);
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not save it. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (busy) return;
    if (capability !== 'allowed') {
      setError('MonieNaija has not switched this on for you. Nothing was sent.');
      return;
    }
    if (sessionExpired) {
      setError('You were signed out. Sign in again.');
      return;
    }
    if (!selected) {
      setError('Choose where the money goes.');
      return;
    }
    const parsed = minor(amountStr);
    if (!parsed) {
      setError('Enter an amount.');
      return;
    }
    if (!/^\d{4,12}$/.test(pin)) {
      setError('Enter your PIN.');
      return;
    }
    let effectiveIdempotencyKey = idempotencyKey;
    let effectiveCreatedAt =
      restoredIntent?.createdAt ?? (staleIntent ? staleIntent.createdAt : null);
    if (staleIntent || restoredIntent) {
      const anchor = (staleIntent ?? restoredIntent)!;
      const candidate = {
        walletAccountId: walletId,
        beneficiaryId: selected.id,
        amountMinor: parsed,
        currency: 'NGN' as const,
      };
      const matches = matchesPendingAgentBankIntent(anchor, candidate);
      if (!matches) {
        const unresolved = await isExactPendingUnresolvedOnServer(anchor.idempotencyKey);
        if (unresolved) {
          setError(
            'Your last transfer is not confirmed yet. Look in History first. Nothing was sent.',
          );
          return;
        }
        effectiveIdempotencyKey = `agent-bank-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        effectiveCreatedAt = new Date().toISOString();
        setIdempotencyKey(effectiveIdempotencyKey);
      } else {
        effectiveIdempotencyKey = anchor.idempotencyKey;
        effectiveCreatedAt = anchor.createdAt;
        setIdempotencyKey(effectiveIdempotencyKey);
      }
    } else {
      effectiveCreatedAt = new Date().toISOString();
    }
    setBusy(true);
    setError('');
    const pinSnap = pin;
    setPin('');
    try {
      await savePendingAgentBankWithdrawalIntent({
        agentId: 'agent',
        beneficiaryId: selected.id,
        amountMinor: parsed,
        currency: 'NGN',
        idempotencyKey: effectiveIdempotencyKey,
        createdAt: effectiveCreatedAt ?? new Date().toISOString(),
      });
    } catch {
      setError('This phone could not start the transfer safely. Nothing was sent.');
      setBusy(false);
      return;
    }
    try {
      const r = await AgentBankWithdrawalApi.initiate(
        {
          walletAccountId: walletId,
          beneficiaryId: selected.id,
          amountMinor: parsed,
          pin: pinSnap,
        },
        effectiveIdempotencyKey,
      );
      setResult(r as unknown as typeof result);
      try {
        await clearPendingAgentBankWithdrawalIntent('agent');
      } catch {
        // The withdrawal itself succeeded — never turn a cleanup failure into a failed payment.
        // The intent is already reconciled server-side; flag it so it is not retried blindly.
        setCleanupWarning('The money was sent. Do not send it again.');
      }
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      // Session expiry is NOT a PIN rejection and NOT a definitive business refusal. The saved
      // intent (with its original idempotency key) is deliberately left in place: an Agent who
      // signs back in must reconcile that key rather than start a fresh withdrawal.
      if (isSessionExpiryError(e)) {
        setSessionExpired(true);
        setError('You were signed out before this was sent. Sign in and look in History.');
      } else if (status === 401 || status === 403) setError('Wrong PIN. Try again.');
      else if (status === 409 || status === 400)
        setError(e instanceof ApiError ? e.message : 'This could not be done. Contact support.');
      else
        setError(
          'We do not know yet whether this went through. Look in History before you send again.',
        );
    } finally {
      setBusy(false);
    }
  };

  if (isLoading)
    return (
      <View style={styles.loading}>
        <Text style={styles.body} accessibilityLiveRegion="polite">
          Loading…
        </Text>
      </View>
    );
  if (result) {
    return (
      <View style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.successPanel}>
            <Text
              style={styles.title}
              testID="agent-bank-withdrawal-success"
              accessibilityRole="header"
              accessibilityLiveRegion="polite"
            >
              {result.state === 'RESERVED' ? 'Transfer sent' : statusWord(result.state)}
            </Text>
            {result.state === 'RESERVED' && (
              <Text style={styles.body}>
                Waiting for the bank to confirm. Do not send it again. Look in History for the
                result.
              </Text>
            )}
            {!!result.operationReference && (
              <>
                <Text style={styles.label}>Reference</Text>
                <Text style={styles.reference} selectable>
                  {result.operationReference}
                </Text>
              </>
            )}
            {!!cleanupWarning && (
              <Text style={styles.body} testID="bank-cleanup-warning">
                {cleanupWarning}
              </Text>
            )}
          </View>
          <Button label="Done" onPress={() => navigation.navigate('Home' as never)} />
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
        {!!staleIntent && (
          <Card testID="stale-recovery-banner" style={styles.staleCard}>
            <Text style={styles.cardTitle} accessibilityRole="header">
              Transfer not confirmed yet
            </Text>
            <Text style={styles.muted}>
              Amount {formatMinor(staleIntent.amountMinor)} from{' '}
              {new Date(staleIntent.createdAt).toLocaleDateString()}. The bank may still be working
              on it.
            </Text>
            <Button
              label="Continue with the same details"
              onPress={() => {
                setSelectedId(staleIntent.beneficiaryId);
                setAmountStr((Number(staleIntent.amountMinor) / 100).toString());
              }}
              testID="stale-resume"
            />
            <Button
              label="I have checked. Clear it"
              onPress={toPressHandler(handleClearStale)}
              testID="stale-clear"
              variant="outline"
            />
          </Card>
        )}
        <Text style={styles.title} accessibilityRole="header">
          Transfer to bank
        </Text>
        <Text style={styles.body}>Send float to your own bank account.</Text>
        {!!error && (
          <View style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}
        {loadFailed && (
          <Button
            label="Try again"
            variant="outline"
            testID="bank-load-retry"
            onPress={toPressHandler(load)}
          />
        )}
        {capability !== 'allowed' && (
          <View style={styles.gatedCard} testID="bank-not-available">
            <Text style={styles.cardTitle}>Transfer to bank is off</Text>
            <Text style={styles.body}>
              {capability === 'loading'
                ? 'Loading…'
                : 'MonieNaija has not switched this on for you. Nothing was sent.'}
            </Text>
          </View>
        )}
        {capability === 'allowed' && (
          <>
            {beneficiaries.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.body}>No bank account yet. Add one below.</Text>
              </View>
            ) : (
              <>
                <Text style={styles.label}>Send to</Text>
                <View
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Send to"
                  style={styles.destinationList}
                >
                  {beneficiaries.map((b, index) => (
                    <Pressable
                      key={b.id}
                      ref={(el: unknown) => {
                        destinationRefs.current[index] = el as { focus?: () => void } | null;
                      }}
                      testID={`beneficiary-${b.id}`}
                      accessibilityRole="radio"
                      accessibilityState={{
                        selected: b.id === selectedId,
                        checked: b.id === selectedId,
                      }}
                      aria-checked={b.id === selectedId}
                      tabIndex={
                        Platform.OS === 'web'
                          ? b.id === selectedId || (selectedId === null && index === 0)
                            ? 0
                            : -1
                          : undefined
                      }
                      {...({ onKeyDown: destinationKeyDown(index) } as Record<string, unknown>)}
                      accessibilityLabel={`${b.nickname ?? b.displayName}, ${bankName(b.bankCode)}, account ending ${(b.receivingNumber ?? '').slice(-4)}`}
                      onPress={() => setSelectedId(b.id)}
                      style={({ pressed }) => [
                        styles.row,
                        b.id === selectedId && styles.active,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.rowTitle}>{b.nickname ?? b.displayName}</Text>
                      <Text style={styles.muted}>
                        {bankName(b.bankCode)} ·{' '}
                        {(b.receivingNumber ?? '').replace(/.(?=.{4})/g, '•')}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            <Button
              label={showAdd ? 'Close' : 'Add bank account'}
              onPress={() => setShowAdd((v) => !v)}
              testID="toggle-add-beneficiary"
            />
            {showAdd && (
              <Card style={{ gap: 8 }}>
                <BankPicker
                  banks={banks}
                  failed={banksFailed}
                  chosen={bankCode}
                  onChoose={(code) => {
                    setBankCode(code);
                    setEnquiry(null);
                  }}
                  onRetry={loadBanks}
                />
                <Input
                  label="Account number"
                  accessibilityLabel="Account number, 10 digits"
                  placeholder="10 digits"
                  value={accountNumber}
                  onChangeText={setAccountNumber}
                  testID="add-account-number"
                  keyboardType="number-pad"
                  maxLength={10}
                  returnKeyType="next"
                />
                <Input
                  label="Short name (optional)"
                  accessibilityLabel="Nickname, optional"
                  placeholder="For example, My GTBank"
                  value={nickname}
                  onChangeText={setNickname}
                  testID="add-nickname"
                  returnKeyType="done"
                  onSubmitEditing={toPressHandler(enquire)}
                />
                <Button
                  label={busy ? 'Checking…' : 'Check account'}
                  onPress={toPressHandler(enquire)}
                  disabled={busy}
                  testID="add-enquire"
                />
                {enquiry?.outcome === 'RESOLVED' && (
                  <View style={styles.verifiedCard}>
                    <Text style={styles.okLabel}>Send to</Text>
                    <Text style={styles.ok} testID="enquiry-account-name">
                      {enquiry.accountName}
                    </Text>
                  </View>
                )}
                <Button
                  label="Save"
                  onPress={toPressHandler(saveBeneficiary)}
                  disabled={busy || enquiry?.outcome !== 'RESOLVED'}
                  testID="add-save"
                />
              </Card>
            )}

            <AmountInput
              label="Amount to send"
              value={amountStr}
              inputTestID="bank-amount"
              onChangeValue={(s) => setAmountStr(s)}
            />
            {pricing && (
              <View style={styles.pricingCard} testID="pricing-preview">
                <View style={styles.pricingRow}>
                  <Text style={styles.body}>Transfer amount</Text>
                  <Text style={styles.pricingValue}>{formatMinor(pricing.principalMinor)}</Text>
                </View>
                <View style={styles.pricingRow}>
                  <Text style={styles.body}>Fee</Text>
                  <Text style={styles.pricingValue}>{formatMinor(pricing.feeMinor)}</Text>
                </View>
                <View style={styles.pricingRow}>
                  <Text style={styles.body}>VAT</Text>
                  <Text style={styles.pricingValue}>{formatMinor(pricing.vatMinor)}</Text>
                </View>
                <View style={styles.totalRow}>
                  <Text style={styles.totalText}>Total</Text>
                  <Text style={styles.totalText}>{formatMinor(pricing.totalDebitMinor)}</Text>
                </View>
              </View>
            )}
            {pricingBusy && (
              <Text style={styles.muted} accessibilityLiveRegion="polite">
                Working out the fee…
              </Text>
            )}
            {pricingError && !pricingBusy && (
              <View
                style={styles.pendingBanner}
                testID="pricing-unavailable"
                accessibilityLiveRegion="polite"
              >
                <Text style={styles.body}>
                  The fee cannot be shown right now. You will see it on the receipt.
                </Text>
              </View>
            )}
            {!!selected && !!minor(amountStr) && (
              <View style={styles.authorizeCard} testID="bank-authorize-summary">
                <Text style={styles.cardTitle}>Confirm bank transfer</Text>
                <Text style={styles.body}>
                  Enter your PIN to send {formatMinor(minor(amountStr)!)} to{' '}
                  {selected.nickname ?? selected.displayName} (
                  {(selected.receivingNumber ?? '').replace(/.(?=.{4})/g, '•')})
                  {selected.bankCode ? ` at ${bankName(selected.bankCode)}` : ''}.
                </Text>
              </View>
            )}
            <Input
              label="Your PIN"
              accessibilityLabel="Transaction PIN"
              testID="bank-pin"
              secureTextEntry
              keyboardType="number-pad"
              maxLength={12}
              icon="lock"
              placeholder="4 digits"
              returnKeyType="done"
              onSubmitEditing={toPressHandler(submit)}
              value={pin}
              onChangeText={setPin}
            />
            {!!cleanupWarning && (
              <Text style={styles.muted} testID="bank-cleanup-warning">
                {cleanupWarning}
              </Text>
            )}
            {!selected && <Text style={styles.muted}>Choose where the money goes.</Text>}
            <Button
              testID="bank-submit"
              label="Send to bank"
              onPress={toPressHandler(submit)}
              loading={busy}
              disabled={!selected || busy || sessionExpired}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: brand.surface.page,
  },
  content: { padding: theme.spacing.xl, gap: theme.spacing.md },
  title: { fontSize: theme.typography.sizes.xxl, fontWeight: '700', color: brand.ink.strong },
  cardTitle: { fontSize: theme.typography.sizes.base, fontWeight: '700', color: brand.ink.strong },
  body: { fontSize: theme.typography.sizes.sm, color: brand.ink.body, lineHeight: 20 },
  label: { fontSize: theme.typography.sizes.sm, fontWeight: '700', color: brand.ink.body },
  destinationList: { gap: theme.spacing.sm },
  row: {
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
    backgroundColor: brand.surface.page,
    gap: 2,
    minHeight: 56,
    justifyContent: 'center',
  },
  active: { borderColor: brand.green.main, borderWidth: 2, backgroundColor: brand.wash.mint },
  rowTitle: { fontSize: theme.typography.sizes.base, fontWeight: '600', color: brand.ink.strong },
  muted: { color: brand.ink.muted, fontSize: 12, lineHeight: 16 },
  error: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
  },
  ok: { color: brand.ink.strong, fontWeight: '600' },
  okLabel: { color: brand.green.dark, fontWeight: '600', fontSize: theme.typography.sizes.sm },
  verifiedCard: {
    backgroundColor: brand.wash.mint,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
    gap: 2,
  },
  emptyCard: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
  },
  staleCard: { gap: 8, backgroundColor: brand.wash.cream, borderColor: 'transparent' },
  gatedCard: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  pendingBanner: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
  },
  pricingCard: {
    backgroundColor: brand.surface.tile,
    borderColor: brand.surface.tileBorder,
    borderWidth: 1,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  pricingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  pricingValue: { fontSize: theme.typography.sizes.sm, fontWeight: '600', color: brand.ink.strong },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  totalText: { fontSize: theme.typography.sizes.base, fontWeight: '700', color: brand.ink.strong },
  authorizeCard: {
    backgroundColor: brand.wash.mint,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  successPanel: {
    backgroundColor: brand.wash.mint,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  reference: { fontSize: theme.typography.sizes.base, fontWeight: '600', color: brand.ink.strong },
  pressed: { opacity: 0.75 },
});
