import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { TextStyle } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { editDisplayedAmount, formatEditableAmount } from '../../services/bank-amount-input';
import { RootStackParamList } from '../../navigation/types';
import { Button } from '../../components/Button';
import { BankDirectoryApi, type BankDirectoryEntry } from '../../services/bank-directory';
import {
  BankWithdrawalApi,
  type BankBeneficiary,
  type InitiateBankWithdrawalResult,
} from '../../services/bank-withdrawal';
import {
  BankTransferPricingApi,
  type BankTransferPricing,
} from '../../services/bank-transfer-pricing';
import { ApiClient, ApiError, NetworkError } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import {
  clearPendingBankWithdrawalIntent,
  isStaleIntent,
  loadPendingBankWithdrawalIntent,
  matchesPendingIntent,
  savePendingBankWithdrawalIntent,
} from '../../services/pending-bank-withdrawal';

type Props = NativeStackScreenProps<RootStackParamList, 'BankTransfer'>;

/**
 * ARENA 20 — F05/F09/F06 To Banks entry with AUTOMATIC verification and, since the owner
 * authorized bank execution, a full amount → quote → review → PIN → withdrawal-commitment
 * execution → result/track journey.
 *
 * The written automatic-verification contract overrides the manual "Verify recipient" button
 * still drawn in F05: the name enquiry fires by itself once a complete 10-digit account number
 * and a bank are present (and again whenever either changes), and again fresh whenever an
 * existing saved recipient is selected. There is no Wallet/Bank toggle on this screen and no
 * MonieNaija internal-recipient selector — this route is external banks only.
 *
 * Provider truth only: RESOLVED shows the account name, NOT_FOUND is a definitive miss,
 * UNAVAILABLE (or any transport failure) blocks with "could not check" copy that explicitly
 * does not mean the account is unregistered. Stale or out-of-order responses are dropped by
 * binding every request to the exact (account, bank) pair that initiated it.
 *
 * Execution contract (owner-authorized 2026-12-14):
 * - The recipient binding is created through the existing customer self-service endpoint,
 *   which re-runs the authoritative provider enquiry before storing anything (RESOLVED gate);
 *   an existing verified Saved recipient is reused as-is and never re-saved or un-saved.
 * - Pricing is server-authoritative (`bank-transfer-preview`) — the exact fee the commitment
 *   re-binds inside its own transaction; no fixture figures are shown and no tariff is invented.
 * - Confirm submits through the existing withdrawal-commitment endpoint with a durable
 *   idempotency key (process kill never mints a fresh key for the same logical attempt),
 *   server-side PIN binding, limits, fee re-binding and the registered execution authority.
 *   An unusable provider is an honest refusal — never a bypass and never a fabricated result.
 * - RESERVED means reserved-and-queued, never "the bank has paid"; only a provider-confirmed
 *   outcome says that. Uncertain outcomes keep the recoverable identity and tell the customer
 *   not to resubmit.
 */

type LookupState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'verified'; accountName: string }
  | { phase: 'notFound' }
  | { phase: 'unavailable' };

const ACCOUNT_RE = /^\d{10}$/;

interface WalletSummary {
  id: string;
  currency: string;
  status: string;
  balanceMinor: string | number;
}

function maskAccount(account: string): string {
  return account.length === 10 ? `•••• ••${account.slice(-4)}` : account;
}
/** Decimal string → minor units (no float rounding). */
function minor(value: string): string | null {
  const match = /^(\d{1,15})(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return null;
  const result = `${match[1]}${(match[2] ?? '').padEnd(2, '0')}`.replace(/^0+/, '') || '0';
  return result === '0' ? null : result;
}
function money(value: string): string {
  const v = value.padStart(3, '0');
  return `₦${v.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${v.slice(-2)}`;
}
function newIdempotencyKey(): string {
  return `bank-transfer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function BankTransferScreen({ navigation }: Props) {
  const [accountNumber, setAccountNumber] = useState('');
  const [banks, setBanks] = useState<BankDirectoryEntry[]>([]);
  const [directoryState, setDirectoryState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [bankQuery, setBankQuery] = useState('');
  const [selectedBank, setSelectedBank] = useState<BankDirectoryEntry | null>(null);
  const [saved, setSaved] = useState<BankBeneficiary[]>([]);
  const [savedReadFailed, setSavedReadFailed] = useState(false);
  const [walletsReadFailed, setWalletsReadFailed] = useState(false);
  const [lookup, setLookup] = useState<LookupState>({ phase: 'idle' });
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [wallets, setWallets] = useState<WalletSummary[]>([]);
  /**
   * Recent external destinations from the customer's own history. The transactions projection
   * never exposes full bank account numbers (last four + bank only), so a Recent row preselects
   * the bank and shows the last-four hint; the full number is always typed by the customer.
   */
  const [recent, setRecent] = useState<
    Array<{
      key: string;
      display: string;
      bankCode: string | null;
      last4: string | null;
    }>
  >([]);
  const [recentHint, setRecentHint] = useState<string | null>(null);
  const [stage, setStage] = useState<'details' | 'review'>('details');
  const [amount, setAmount] = useState('');
  const [showAmount, setShowAmount] = useState(false);
  const [amountFocused, setAmountFocused] = useState(false);
  const [amountSelection, setAmountSelection] = useState<
    { start: number; end: number } | undefined
  >();
  const amountKey = useRef<string | undefined>();
  const amountSelectionRef = useRef<{ start: number; end: number } | undefined>();
  useLayoutEffect(() => {
    // v8: p70/p71 entry/bank-picker 'To Banks'; p72 verified recipient
    // 'Confirm bank recipient'; p25 amount 'Transfer'; p14 review
    // 'Review transfer' (PIN entry shares the review screen here).
    navigation.setOptions?.({
      title:
        stage === 'review'
          ? 'Review transfer'
          : showAmount
            ? 'Transfer'
            : lookup.phase === 'verified'
              ? 'Confirm bank recipient'
              : 'To Banks',
    });
  }, [navigation, showAmount, stage, lookup.phase]);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  /** F06 "Save recipient (optional)" — applies to a NEW binding only; never unsaves an existing one. */
  const [saveRecipient, setSaveRecipient] = useState(true);
  const [destinationBeneficiaryId, setDestinationBeneficiaryId] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  useEffect(() => {
    if (!showAmount || !navigation.addListener) return;
    return navigation.addListener('beforeRemove', (event) => {
      event.preventDefault();
      // Keep the resolved destination frozen while a beneficiary/price request is in flight.
      if (reviewBusy) return;
      setShowAmount(false);
      setError('');
    });
  }, [navigation, showAmount, reviewBusy]);
  const [pricing, setPricing] = useState<BankTransferPricing | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<InitiateBankWithdrawalResult | null>(null);
  const [authorizedAmount, setAuthorizedAmount] = useState('0');

  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => newIdempotencyKey());
  const [staleIntent, setStaleIntent] = useState<
    import('../../services/pending-bank-withdrawal').PendingBankWithdrawalIntent | null
  >(null);
  const [restoredIntent, setRestoredIntent] = useState<
    import('../../services/pending-bank-withdrawal').PendingBankWithdrawalIntent | null
  >(null);

  // Monotonic token: every lookup records the key it was issued for; responses for a different
  // (account, bank) pair — or an older request for the same pair — are discarded.
  const requestSeq = useRef(0);
  const inFlightKey = useRef<string | null>(null);
  /** Manual "Try again" nonce: same (account, bank) pair, deliberately re-issued. */
  const [retryNonce, setRetryNonce] = useState(0);

  // Pending-intent storage is owner-scoped: key it by the signed-in customer, never a
  // shared fallback that could leak/block another account's recovery identity.
  const customerIdForRecovery = useAuthStore((s) => s.customerId);

  /**
   * Authoritative server check on the exact outstanding intent via its immutable idempotency
   * identity — never a paginated-history heuristic. Failed/ambiguous lookups fail closed.
   */
  const isExactPendingUnresolvedOnServer = useCallback(async (key: string): Promise<boolean> => {
    try {
      const res = await ApiClient.get<{ state: string }>(
        `/customers/me/withdrawal-commitments/by-idempotency/${encodeURIComponent(key)}`,
      );
      return res?.state === 'RESERVED';
    } catch (e: unknown) {
      const status = (e as { status?: number })?.status;
      if (status === 404) return false; // Never created — no duplicate risk.
      return true; // Fail closed on network/500/401.
    }
  }, []);

  const handleClearStale = useCallback(async () => {
    setError('');
    const anchor = staleIntent ?? restoredIntent;
    if (anchor) {
      const unresolved = await isExactPendingUnresolvedOnServer(anchor.idempotencyKey);
      if (unresolved) {
        setError(
          'This transfer is still pending confirmation on the server. Check history or transfer status before clearing. Nothing was discarded.',
        );
        return;
      }
    }
    try {
      if (customerIdForRecovery) await clearPendingBankWithdrawalIntent(customerIdForRecovery);
    } catch {}
    setStaleIntent(null);
    setRestoredIntent(null);
    setError('');
  }, [customerIdForRecovery, staleIntent, restoredIntent, isExactPendingUnresolvedOnServer]);

  useEffect(() => {
    void (async () => {
      try {
        if (!customerIdForRecovery) return;
        const pending = await loadPendingBankWithdrawalIntent(customerIdForRecovery);
        if (pending) {
          setIdempotencyKey(pending.idempotencyKey);
          setRestoredIntent(pending);
          if (isStaleIntent(pending)) setStaleIntent(pending);
        }
      } catch (e) {
        console.warn('Pending bank-transfer load failed', e);
      }
    })();
  }, [customerIdForRecovery]);

  const loadDirectory = useCallback(() => {
    setDirectoryState('loading');
    BankDirectoryApi.list()
      .then((items) => {
        setBanks(items);
        setDirectoryState('ready');
      })
      .catch(() => setDirectoryState('error'));
  }, []);

  useEffect(loadDirectory, [loadDirectory]);

  useEffect(() => {
    BankWithdrawalApi.listBankBeneficiaries()
      .then((items) => {
        setSaved(items);
        setSavedReadFailed(false);
      })
      .catch(() => setSavedReadFailed(true));
    ApiClient.get<WalletSummary[]>('/customers/me/wallets')
      .then((items) => {
        setWallets(Array.isArray(items) ? items : []);
        setWalletsReadFailed(false);
      })
      .catch(() => setWalletsReadFailed(true));
  }, []);

  const primaryWallet = useMemo(
    () => wallets.find((w) => w.currency === 'NGN' && w.status === 'ACTIVE') ?? null,
    [wallets],
  );

  useEffect(() => {
    let alive = true;
    ApiClient.get<{
      items: Array<{
        type: string;
        counterparty?: {
          displayName?: string | null;
          bankCode?: string | null;
          maskedAccountNumber?: string | null;
        } | null;
      }>;
    }>('/customers/me/transactions?page=1&limit=20')
      .then((history) => {
        if (!alive) return;
        const seen = new Set<string>();
        const rows: Array<{
          key: string;
          display: string;
          bankCode: string | null;
          last4: string | null;
        }> = [];
        for (const item of history.items ?? []) {
          if (item.type !== 'EXTERNAL_BANK_TRANSFER') continue;
          const cp = item.counterparty;
          const masked = cp?.maskedAccountNumber ?? '';
          const last4 = /\d{4}$/.exec(masked)?.[0] ?? null;
          const display = cp?.displayName ?? 'Bank recipient';
          const key = `${cp?.bankCode ?? 'bank'}:${last4 ?? display}`;
          if (seen.has(key)) continue;
          seen.add(key);
          rows.push({ key, display, bankCode: cp?.bankCode ?? null, last4 });
        }
        setRecent(rows);
      })
      .catch(() => {
        /* Recents are optional; the account field and Saved list still work. */
      });
    return () => {
      alive = false;
    };
  }, []);

  const complete = ACCOUNT_RE.test(accountNumber);
  const lookupKey = complete && selectedBank ? `${accountNumber}:${selectedBank.bankCode}` : null;

  /** Any destination change discards the execution binding and quote along with the identity. */
  const resetExecutionState = useCallback(() => {
    setDestinationBeneficiaryId(null);
    setPricing(null);
    setResult(null);
    setSaveRecipient(true);
  }, []);

  useEffect(() => {
    // Identity is cleared the moment the account or bank changes — a verified name is never
    // carried across a different destination.
    setSelectedName(null);
    resetExecutionState();
    if (!lookupKey) {
      requestSeq.current += 1;
      inFlightKey.current = null;
      setLookup({ phase: 'idle' });
      return;
    }
    if (inFlightKey.current === lookupKey) return; // never duplicate an identical lookup
    const seq = ++requestSeq.current;
    inFlightKey.current = lookupKey;
    const [account, bankCode] = lookupKey.split(':') as [string, string];
    setLookup({ phase: 'checking' });
    BankDirectoryApi.enquire({ bankCode, accountNumber: account })
      .then((response) => {
        if (seq !== requestSeq.current) return; // stale / out-of-order response
        inFlightKey.current = null;
        if (
          response.bankCode !== bankCode ||
          response.accountNumber.replace(/\D/g, '') !== account
        ) {
          // Binding mismatch: never show a name resolved for a different destination.
          setLookup({ phase: 'unavailable' });
        } else if (response.outcome === 'RESOLVED' && response.accountName) {
          setLookup({ phase: 'verified', accountName: response.accountName });
          setSelectedName(response.accountName);
        } else if (response.outcome === 'NOT_FOUND') {
          setLookup({ phase: 'notFound' });
        } else {
          setLookup({ phase: 'unavailable' });
        }
      })
      .catch((caught) => {
        if (seq !== requestSeq.current) return;
        inFlightKey.current = null;
        // Network failures and server outages are "could not check" — never a no-match.
        if (caught instanceof ApiError || caught instanceof NetworkError) {
          setLookup({ phase: 'unavailable' });
        } else {
          setLookup({ phase: 'unavailable' });
        }
      });
  }, [lookupKey, accountNumber, retryNonce, resetExecutionState]);

  const chooseBank = (bank: BankDirectoryEntry) => {
    setSelectedBank(bank);
    setBankPickerOpen(false);
    setBankQuery('');
    setStage('details');
    setAmount('');
    setPin('');
  };

  const chooseSaved = (beneficiary: BankBeneficiary) => {
    const account = beneficiary.receivingNumber;
    if (!account || !ACCOUNT_RE.test(account)) return;
    const bank = banks.find((b) => b.bankCode === beneficiary.bankCode) ?? selectedBank ?? null;
    if (!beneficiary.bankCode || !banks.some((b) => b.bankCode === beneficiary.bankCode)) {
      // The stored bank is not in the current directory — do not guess; keep fields intact
      // and let the user pick the bank explicitly.
      setAccountNumber(account);
      setSelectedBank(null);
      setBankPickerOpen(true);
      return;
    }
    setAccountNumber(account);
    setSelectedBank(bank);
    setBankPickerOpen(false);
    setStage('details');
    setAmount('');
    setPin('');
    setRecentHint(null);
  };

  /** Recent rows only expose last-four + bank (privacy projection): preselect the bank and hint. */
  const chooseRecent = (row: {
    display: string;
    bankCode: string | null;
    last4: string | null;
  }) => {
    const bank = row.bankCode ? (banks.find((b) => b.bankCode === row.bankCode) ?? null) : null;
    if (bank) {
      setSelectedBank(bank);
      setBankPickerOpen(false);
    }
    setStage('details');
    setAmount('');
    setPin('');
    setRecentHint(
      `Recent history shows the last four only — finish typing the full account number for ${row.display}${
        row.last4 ? ` (…${row.last4})` : ''
      }.`,
    );
  };

  const filteredBanks = bankQuery.trim()
    ? banks.filter((b) => {
        const q = bankQuery.trim().toLowerCase();
        return (
          b.bankName.toLowerCase().includes(q) ||
          b.shortName.toLowerCase().includes(q) ||
          b.bankCode.toLowerCase().includes(q)
        );
      })
    : banks;

  const verified = lookup.phase === 'verified';

  /** An already-verified Saved recipient for the exact typed destination. */
  const existingDestination = useMemo(
    () =>
      verified && selectedBank
        ? (saved.find(
            (b) =>
              b.bankCode === selectedBank.bankCode && (b.receivingNumber ?? '') === accountNumber,
          ) ?? null)
        : null,
    [verified, selectedBank, saved, accountNumber],
  );

  const amountMinorValue = minor(amount);
  const overBalance =
    !!primaryWallet &&
    !!amountMinorValue &&
    /^\d+$/.test(String(primaryWallet.balanceMinor)) &&
    BigInt(amountMinorValue) > BigInt(String(primaryWallet.balanceMinor));

  /**
   * Review = resolve (or create, through the RESOLVED-gated self-service endpoint) the recipient
   * binding, then fetch the server-authoritative quote. Nothing reaches the ledger here.
   */
  const openReview = async () => {
    if (reviewBusy) return;
    const parsed = minor(amount);
    if (!parsed) {
      setError('Enter an amount greater than zero, with at most two decimal places.');
      return;
    }
    if (!verified || !selectedBank || !selectedName) {
      setError('The recipient has not been confirmed. No payment can continue.');
      return;
    }
    setError('');
    setReviewBusy(true);
    try {
      let beneficiaryId: string | null = existingDestination?.id ?? null;
      if (!beneficiaryId) {
        try {
          const created = await ApiClient.post<{ id: string }>(
            '/customers/me/banking/beneficiaries/bank-accounts',
            {
              bankCode: selectedBank.bankCode,
              accountNumber,
              saveRecipient,
            },
          );
          beneficiaryId = created?.id ?? null;
        } catch (caught) {
          if (caught instanceof ApiError && caught.status === 409) {
            // The destination row already exists (another flow created it) — re-list and
            // match honestly rather than inventing an id.
            try {
              const refreshed = await BankWithdrawalApi.listBankBeneficiaries();
              setSaved(refreshed);
              beneficiaryId =
                refreshed.find(
                  (b) =>
                    b.bankCode === selectedBank.bankCode &&
                    (b.receivingNumber ?? '') === accountNumber,
                )?.id ?? null;
            } catch {
              beneficiaryId = null;
            }
            if (!beneficiaryId) {
              setError(
                'This destination already exists but could not be matched to your recipients. Nothing was sent.',
              );
              return;
            }
          } else if (caught instanceof ApiError && caught.status === 404) {
            setError('Account not found at the destination bank. No payment can continue.');
            setLookup({ phase: 'notFound' });
            return;
          } else if (caught instanceof ApiError && caught.status === 400) {
            setError(
              caught.message ||
                'The recipient could not be verified for transfer. Check the account and bank, then try again.',
            );
            return;
          } else if (caught instanceof ApiError && caught.status === 503) {
            setError(
              'Recipient verification is temporarily unavailable. Nothing was sent and no recipient was stored.',
            );
            return;
          } else {
            setError(
              'The recipient could not be confirmed. Nothing was sent. Try again in a moment.',
            );
            return;
          }
        }
      }
      if (!beneficiaryId) {
        setError('The recipient binding could not be prepared. Nothing was sent.');
        return;
      }
      setDestinationBeneficiaryId(beneficiaryId);
      const quote = await BankTransferPricingApi.preview({
        beneficiaryId,
        amountMinor: parsed,
        walletId: primaryWallet?.id,
      });
      const minorString = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v);
      if (
        quote.beneficiaryId !== beneficiaryId ||
        quote.bankCode !== selectedBank.bankCode ||
        quote.principalMinor !== parsed ||
        quote.currency !== 'NGN' ||
        quote.pricingSource === 'AMBIGUOUS_PRICING' ||
        !minorString(quote.feeMinor) ||
        !minorString(quote.vatMinor) ||
        !minorString(quote.totalDebitMinor) ||
        BigInt(quote.principalMinor) + BigInt(quote.feeMinor) + BigInt(quote.vatMinor) !==
          BigInt(quote.totalDebitMinor)
      ) {
        setError(
          'The quote returned does not match this recipient and amount. Nothing was sent; review again.',
        );
        return;
      }
      setPricing(quote);
      setStage('review');
      setShowAmount(false);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 400) {
        setError(caught.message || 'This amount could not be priced. Nothing was sent.');
      } else {
        setError('A transfer quote could not be prepared. Nothing was sent.');
      }
    } finally {
      setReviewBusy(false);
    }
  };

  /**
   * F06 Save option (v2 Part B semantics): for a NEW binding the preference is set at creation
   * and can be revised while reviewing — it only ever touches `saved_at` on this row. An
   * existing Saved recipient's preference is never changed from this transfer.
   */
  const changeSavePreference = async (next: boolean) => {
    if (!destinationBeneficiaryId || existingDestination || submitting) return;
    const previous = saveRecipient;
    setSaveRecipient(next);
    try {
      await ApiClient.patch(`/customers/me/banking/beneficiaries/${destinationBeneficiaryId}`, {
        saved: next,
      });
    } catch {
      setSaveRecipient(previous);
      setError(
        'The saving preference could not be updated. The transfer itself is unaffected — you can still continue.',
      );
    }
  };

  const submit = async () => {
    if (submitting || reviewBusy) return;
    if (!customerIdForRecovery) {
      setError('Your session is unavailable. Sign in again before sending. Nothing was sent.');
      return;
    }
    if (!primaryWallet) {
      setError(
        walletsReadFailed
          ? 'Your wallet could not be loaded, so this transfer cannot be checked. Nothing was sent.'
          : 'No active NGN wallet is available.',
      );
      return;
    }
    if (
      pricing &&
      /^\d+$/.test(String(primaryWallet.balanceMinor)) &&
      BigInt(pricing.totalDebitMinor) > BigInt(String(primaryWallet.balanceMinor))
    ) {
      setError('The total debit, including fees, is more than your available balance.');
      return;
    }
    if (!destinationBeneficiaryId) {
      setError('The recipient could not be prepared. Re-check the account and try again.');
      return;
    }
    const parsed = minor(amount);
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

    // Recovery safeguard: an unresolved earlier attempt must not be silently overwritten by a
    // different logical transfer (same contract as the bank-withdrawal journey).
    let effectiveIdempotencyKey = idempotencyKey;
    let effectiveCreatedAt = restoredIntent?.createdAt ?? staleIntent?.createdAt ?? null;
    if (staleIntent || restoredIntent) {
      const anchor = staleIntent ?? restoredIntent!;
      const candidate = {
        walletAccountId: primaryWallet.id,
        beneficiaryId: destinationBeneficiaryId,
        amountMinor: parsed,
        currency: 'NGN' as const,
      };
      let matches = true;
      try {
        matches = matchesPendingIntent(anchor, candidate);
      } catch {}
      if (!matches) {
        const unresolved = await isExactPendingUnresolvedOnServer(anchor.idempotencyKey);
        if (unresolved) {
          setError(
            'A previous transfer is still pending confirmation. Check your history or transfer status before starting a new one. Nothing was sent.',
          );
          return;
        }
        effectiveIdempotencyKey = newIdempotencyKey();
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

    setSubmitting(true);
    setError('');
    const pinSnapshot = pin;
    setPin('');
    // Durable persistence is mandatory: without it a process death could lose the recovery
    // identity and cause a duplicate debit.
    try {
      await savePendingBankWithdrawalIntent({
        customerId: customerIdForRecovery,
        walletAccountId: primaryWallet.id,
        beneficiaryId: destinationBeneficiaryId,
        amountMinor: parsed,
        currency: 'NGN',
        idempotencyKey: effectiveIdempotencyKey,
        createdAt: effectiveCreatedAt ?? new Date().toISOString(),
      });
    } catch {
      setError(
        'Could not save recovery information. Please check storage permissions and try again. Nothing was sent.',
      );
      setSubmitting(false);
      return;
    }
    try {
      const initiated = await BankWithdrawalApi.initiate(
        {
          walletAccountId: primaryWallet.id,
          beneficiaryId: destinationBeneficiaryId,
          amountMinor: parsed,
          pin: pinSnapshot,
        },
        effectiveIdempotencyKey,
      );
      setAuthorizedAmount(parsed);
      setResult(initiated);
      try {
        await clearPendingBankWithdrawalIntent(customerIdForRecovery);
      } catch {}
    } catch (caught: unknown) {
      const status = caught instanceof ApiError ? caught.status : 0;
      if (status === 401 || status === 403) {
        // A rejection response alone does not prove no commitment was recorded for
        // this key; keep the pending intent and direct the customer to check first.
        setError(
          'Your session or PIN was rejected. Do not submit again until you check your history or transfer status for this attempt.',
        );
      } else if (status === 503) {
        setError(
          'Bank transfers are not available right now. Do not submit again until you check your history or transfer status for this attempt.',
        );
      } else if (status === 409 || status === 400) {
        setError(
          caught instanceof ApiError && caught.message
            ? `${caught.message} Check your history or transfer status before trying again.`
            : 'This transfer could not be completed. Check your history or transfer status before trying again.',
        );
      } else {
        setError(
          'We could not confirm the outcome of this transfer. Do not submit it again; check your history or contact support.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const resetAll = () => {
    setResult(null);
    setShowAmount(false);
    setAccountNumber('');
    setSelectedBank(null);
    setStage('details');
    setAmount('');
    setPin('');
    setError('');
    setSelectedName(null);
    setLookup({ phase: 'idle' });
    inFlightKey.current = null;
    requestSeq.current += 1;
    resetExecutionState();
    setIdempotencyKey(newIdempotencyKey());
    setStaleIntent(null);
    setRestoredIntent(null);
  };

  if (result) {
    const trackable = !!result.operationReference;
    const headline =
      result.state === 'RESERVED'
        ? 'Transfer authorised'
        : result.state === 'SETTLED'
          ? 'Transfer settled'
          : 'Transfer released';
    const body =
      result.state === 'RESERVED'
        ? // RESERVED means the amount is reserved and the dispatch is queued. It does not mean
          // the bank has paid — only the bank saying so does, and this screen never claims it.
          'Your funds are reserved. The bank has not confirmed payment yet; you will be able to track this transfer once it enters the bank network.'
        : result.state === 'SETTLED'
          ? 'This transfer has been settled on the strength of an independently verified provider outcome.'
          : 'The reservation for this transfer was released and the funds returned to your wallet.';
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.resultCard} testID="bank-transfer-result">
            <Text style={styles.fixtureLabel}>To Banks</Text>
            <Text style={styles.resultTitle} testID="bank-transfer-result-title">
              {headline}
            </Text>
            <Text style={styles.resultBody}>{body}</Text>
            {result.replayed && (
              <Text style={styles.resultBody}>
                This is a record of your earlier submission, not a new one.
              </Text>
            )}
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Amount</Text>
              <Text style={styles.reviewValue}>{money(authorizedAmount)}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Reference</Text>
              <Text style={styles.reviewValue} selectable>
                {result.operationReference ?? result.commitmentId}
              </Text>
            </View>
          </View>
          {trackable ? (
            <Button
              testID="track-transfer"
              label="Track this transfer"
              onPress={() =>
                navigation.navigate('TransferStatus', {
                  operationReference: result.operationReference as string,
                })
              }
            />
          ) : (
            <Text style={styles.footerNote}>
              This transfer is registered but has no bank dispatch reference yet. Check your
              transaction history before making another transfer.
            </Text>
          )}
          <Button label="Done" variant="outline" onPress={() => navigation.navigate('Home')} />
          <Button label="Make another transfer" variant="outline" onPress={resetAll} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  // The amount step is only reachable for the current resolved (account, bank) pair.
  // Changing recipient returns to the original entry/lookup flow; review still performs the
  // existing server-side beneficiary and pricing checks.
  if (showAmount && verified && selectedBank && selectedName && stage === 'details') {
    const parsedAmount = minor(amount);
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView
          contentContainerStyle={styles.amountContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.amountRecipient}>
            <View style={styles.amountAvatar}>
              <Text style={styles.amountInitials}>
                {selectedName
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0])
                  .join('')
                  .toUpperCase()}
              </Text>
            </View>
            <View style={styles.savedText}>
              <Text style={styles.verifiedName}>{selectedName}</Text>
              <Text style={styles.verifiedMeta}>{selectedBank.bankName}</Text>
              <Text style={styles.verifiedMeta}>Acct: {maskAccount(accountNumber)}</Text>
            </View>
            <TouchableOpacity
              style={{
                minWidth: 44,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
              }}
              accessibilityRole="button"
              accessibilityLabel="Change recipient"
              testID="change-recipient"
              disabled={reviewBusy}
              onPress={() => {
                setShowAmount(false);
                setError('');
              }}
            >
              <Feather name="edit-2" size={18} color={theme.colors.board.greenDeep} />
            </TouchableOpacity>
          </View>
          <View style={styles.field} testID="bank-amount-stage">
            <Text style={styles.amountLabel}>Amount</Text>
            <TextInput
              testID="bank-amount"
              accessibilityLabel="Amount in NGN"
              style={[
                styles.amountInput,
                Platform.OS === 'web' &&
                  ({
                    outlineColor: theme.colors.board.green,
                  } as unknown as TextStyle),
              ]}
              keyboardType="decimal-pad"
              placeholder="₦0.00"
              placeholderTextColor={theme.colors.neutral.gray}
              value={
                !amountFocused && parsedAmount ? money(parsedAmount) : formatEditableAmount(amount)
              }
              selection={amountSelection}
              onSelectionChange={(event) => {
                amountSelectionRef.current = event.nativeEvent.selection;
                setAmountSelection(event.nativeEvent.selection);
              }}
              onKeyPress={(event) => {
                amountKey.current = event.nativeEvent.key;
              }}
              onFocus={() => {
                setAmountFocused(true);
                amountSelectionRef.current = undefined;
                setAmountSelection(undefined);
                if (parsedAmount && /^\d+(?:\.\d{0,2})?$/.test(amount)) {
                  const [whole, fraction = ''] = amount.split('.');
                  setAmount(`${whole}.${fraction.padEnd(2, '0')}`);
                }
              }}
              onBlur={() => {
                setAmountFocused(false);
                amountSelectionRef.current = undefined;
                setAmountSelection(undefined);
              }}
              onChangeText={(text) => {
                const previous = amountFocused
                  ? formatEditableAmount(amount)
                  : parsedAmount
                    ? money(parsedAmount)
                    : formatEditableAmount(amount);
                const result = editDisplayedAmount(
                  previous,
                  text,
                  amountKey.current,
                  amountSelectionRef.current,
                );
                amountKey.current = undefined;
                setAmount(result.raw);
                amountSelectionRef.current = {
                  start: result.caret,
                  end: result.caret,
                };
                setAmountSelection(amountSelectionRef.current);
                setError('');
              }}
            />
            <View style={styles.amountChips}>
              {['1000', '2000', '5000', '10000'].map((preset) => (
                <TouchableOpacity
                  key={preset}
                  accessibilityRole="button"
                  accessibilityLabel={`Set amount ${preset} naira`}
                  accessibilityState={{
                    selected: !!parsedAmount && parsedAmount === minor(preset),
                  }}
                  onPress={() => {
                    setAmount(preset);
                    setAmountSelection(undefined);
                    setError('');
                  }}
                  style={[
                    styles.amountChip,
                    !!parsedAmount && parsedAmount === minor(preset) && styles.amountChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.amountChipText,
                      !!parsedAmount &&
                        parsedAmount === minor(preset) &&
                        styles.amountChipTextSelected,
                    ]}
                  >
                    {money(`${preset}00`).slice(0, -3)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          {!!error && (
            <Text style={styles.errorText} testID="bank-error" accessibilityRole="alert">
              {error}
            </Text>
          )}
          <View style={styles.amountActions}>
            <Button
              testID="review-transfer"
              label={reviewBusy ? 'Preparing review…' : 'Review transfer'}
              loading={reviewBusy}
              disabled={reviewBusy}
              onPress={() => void openReview()}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!!error && (
          <Text style={styles.errorText} testID="bank-error">
            {error}
          </Text>
        )}

        {(staleIntent || restoredIntent) && !error && (
          <View style={styles.resultCard} testID="stale-recovery-banner">
            <Text style={styles.resultTitle}>Unconfirmed transfer</Text>
            <Text style={styles.resultBody}>
              {restoredIntent
                ? `Amount ${money(restoredIntent.amountMinor)} from ${new Date(
                    restoredIntent.createdAt,
                  ).toLocaleDateString()}. It may still be processing.`
                : 'A previous transfer may still be processing.'}
            </Text>
            <Button
              testID="stale-clear"
              label="Dismiss — after checking it is finished"
              variant="outline"
              size="small"
              onPress={() => void handleClearStale()}
            />
          </View>
        )}

        <View style={styles.field}>
          <Text style={styles.label}>Recipient’s account number</Text>
          <TextInput
            testID="bank-account-number"
            accessibilityLabel="Recipient account number"
            style={styles.input}
            keyboardType="number-pad"
            maxLength={10}
            placeholder="Enter account number"
            placeholderTextColor={theme.colors.neutral.gray}
            value={accountNumber}
            onChangeText={(text) => {
              setAccountNumber(text.replace(/\D/g, ''));
              setStage('details');
              setAmount('');
              setPin('');
              setRecentHint(null);
            }}
          />
          {!!recentHint && (
            <Text style={styles.hintText} testID="recent-hint">
              {recentHint}
            </Text>
          )}
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>Select bank</Text>
          <TouchableOpacity
            testID="bank-picker-toggle"
            accessibilityRole="button"
            accessibilityLabel={selectedBank ? `Bank: ${selectedBank.bankName}` : 'Select bank'}
            accessibilityState={{ expanded: bankPickerOpen }}
            style={styles.selector}
            onPress={() => setBankPickerOpen((open) => !open)}
          >
            <Text style={[styles.selectorText, !selectedBank && styles.selectorPlaceholder]}>
              {selectedBank ? selectedBank.bankName : 'Choose the recipient’s bank'}
            </Text>
            <Feather
              name={bankPickerOpen ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={theme.colors.neutral.slate}
            />
          </TouchableOpacity>
        </View>

        {bankPickerOpen && (
          <View style={styles.picker}>
            {directoryState === 'loading' && (
              <View style={styles.pickerRow}>
                <ActivityIndicator color={theme.colors.board.green} />
                <Text style={styles.pickerMuted}>Loading banks…</Text>
              </View>
            )}
            {directoryState === 'error' && (
              <View style={styles.pickerRow}>
                <Text style={styles.pickerMuted}>
                  The bank list could not be loaded. Retry before choosing a bank.
                </Text>
                <Button label="Retry" variant="outline" size="small" onPress={loadDirectory} />
              </View>
            )}
            {directoryState === 'ready' && (
              <>
                <Text style={styles.pickerTitle}>Select bank</Text>
                <TextInput
                  testID="bank-search"
                  accessibilityLabel="Search banks"
                  style={styles.input}
                  placeholder="Search banks"
                  placeholderTextColor={theme.colors.neutral.gray}
                  value={bankQuery}
                  onChangeText={setBankQuery}
                />
                <ScrollView style={styles.pickerList} keyboardShouldPersistTaps="handled">
                  {filteredBanks.map((bank) => (
                    <TouchableOpacity
                      key={bank.bankCode}
                      testID={`bank-option-${bank.bankCode}`}
                      accessibilityRole="button"
                      accessibilityLabel={bank.bankName}
                      accessibilityState={{
                        selected: selectedBank?.bankCode === bank.bankCode,
                      }}
                      style={styles.pickerItem}
                      onPress={() => chooseBank(bank)}
                    >
                      <View style={styles.pickerIdentity}>
                        <View style={styles.pickerAvatar}>
                          <Text style={styles.pickerInitial}>
                            {bank.bankName.slice(0, 1).toUpperCase()}
                          </Text>
                        </View>
                        <Text style={styles.pickerItemText}>{bank.bankName}</Text>
                      </View>
                      <Feather
                        name={selectedBank?.bankCode === bank.bankCode ? 'check' : 'chevron-right'}
                        size={16}
                        color={theme.colors.board.green}
                      />
                    </TouchableOpacity>
                  ))}
                  {filteredBanks.length === 0 && (
                    <Text style={styles.pickerMuted}>No banks match your search.</Text>
                  )}
                </ScrollView>
              </>
            )}
          </View>
        )}

        {/* Automatic verification result — no manual Verify button exists on this screen. */}
        {lookup.phase === 'checking' && (
          <View style={[styles.resultCard, styles.resultChecking]} testID="lookup-checking">
            <ActivityIndicator color={theme.colors.board.green} />
            <Text style={styles.resultTitle}>Checking this account…</Text>
            <Text style={styles.resultBody}>
              We’re asking the bank to confirm the account name.
            </Text>
          </View>
        )}
        {lookup.phase === 'verified' && (
          <View style={[styles.resultCard, styles.resultVerified]} testID="lookup-verified">
            <View style={styles.verifiedBadge}>
              <Feather name="check" size={16} color={theme.colors.neutral.white} />
            </View>
            <Text style={styles.resultTitle}>Account verified</Text>
            <Text style={styles.resultBody}>Confirm the name and bank before sending.</Text>
            <Text style={styles.verifiedName}>{lookup.accountName}</Text>
            <Text style={styles.verifiedMeta}>
              {selectedBank?.bankName} · {maskAccount(accountNumber)}
            </Text>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Bank</Text>
              <Text style={styles.reviewValue}>{selectedBank?.bankName}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Account number</Text>
              <Text style={styles.reviewValue}>{maskAccount(accountNumber)}</Text>
            </View>
            <Text style={styles.resultBody}>
              Save recipient (optional) — find this account more quickly next time. You can choose
              this when you review the transfer; it never gates continuing.
            </Text>
          </View>
        )}
        {lookup.phase === 'notFound' && (
          <View style={[styles.resultCard, styles.resultError]} testID="lookup-not-found">
            <Text style={styles.resultTitle}>Account not found at this bank</Text>
            <Text style={styles.resultBody}>
              Check the account number and bank, then try again. No payment can continue.
            </Text>
          </View>
        )}
        {lookup.phase === 'unavailable' && (
          <View style={[styles.resultCard, styles.resultError]} testID="lookup-unavailable">
            <Text style={styles.resultTitle}>We couldn’t check this account</Text>
            <Text style={styles.resultBody}>
              Please try again before continuing. This does not mean the account doesn’t exist — no
              recipient has been confirmed.
            </Text>
            <Button
              label="Try again"
              variant="outline"
              size="small"
              onPress={() => {
                // Same destination, deliberate re-issue: bump the nonce so the effect runs again.
                inFlightKey.current = null;
                setLookup({ phase: 'idle' });
                setRetryNonce((value) => value + 1);
              }}
            />
          </View>
        )}

        {(() => {
          const typed = accountNumber;
          // F05 — typing filters Recent and Saved. Saved rows carry the full number (prefix
          // match); Recent rows only ever expose the last four, so they filter from the 7th
          // typed digit (bank-held suffix positions) onward.
          const recentRows = recent.filter((row) => {
            if (!typed || typed.length < 7) return true;
            return row.last4 ? row.last4.startsWith(typed.slice(6)) : true;
          });
          if (recentRows.length === 0) return null;
          return (
            <View style={styles.section} testID="recent-section">
              <Text style={styles.sectionTitle}>Recent</Text>
              {recentRows.map((row) => (
                <TouchableOpacity
                  key={row.key}
                  testID={`recent-${row.key}`}
                  accessibilityRole="button"
                  style={styles.savedRow}
                  onPress={() => chooseRecent(row)}
                >
                  <View style={styles.savedAvatar}>
                    <Feather name="clock" size={16} color={theme.colors.board.greenDeep} />
                  </View>
                  <View style={styles.savedText}>
                    <Text style={styles.savedName}>{row.display}</Text>
                    <Text style={styles.savedMeta}>
                      {row.bankCode ?? 'Bank'}
                      {row.last4 ? ` · ****${row.last4}` : ''}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
                </TouchableOpacity>
              ))}
            </View>
          );
        })()}

        {savedReadFailed && (
          <Text style={styles.footerNote} testID="saved-read-failed">
            Saved recipients could not be loaded. You can still enter an account number above.
          </Text>
        )}
        {saved.some((b) => b.saved !== false) && (
          <View style={styles.section} testID="saved-section">
            <Text style={styles.sectionTitle}>Saved</Text>
            {saved
              .filter(
                (beneficiary) =>
                  beneficiary.saved !== false &&
                  (!accountNumber ||
                    (beneficiary.receivingNumber ?? '')
                      .replace(/\D/g, '')
                      .startsWith(accountNumber)),
              )
              .map((beneficiary) => (
                <TouchableOpacity
                  key={beneficiary.id}
                  testID={`saved-${beneficiary.id}`}
                  accessibilityRole="button"
                  style={styles.savedRow}
                  onPress={() => chooseSaved(beneficiary)}
                >
                  <View style={styles.savedAvatar}>
                    <Text style={styles.savedInitials}>
                      {(beneficiary.destinationName ?? beneficiary.displayName)
                        .slice(0, 2)
                        .toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.savedText}>
                    <Text style={styles.savedName}>
                      {beneficiary.nickname ??
                        beneficiary.destinationName ??
                        beneficiary.displayName}
                    </Text>
                    <Text style={styles.savedMeta}>
                      {beneficiary.bankCode ?? 'Bank'} ·{' '}
                      {beneficiary.receivingNumber
                        ? maskAccount(beneficiary.receivingNumber)
                        : 'account on file'}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
                </TouchableOpacity>
              ))}
          </View>
        )}

        {/* Progression stays closed until the automatic lookup resolves (F01). */}
        {!verified && (
          <View style={styles.footer}>
            <Button
              testID="continue-to-amount"
              label="Continue to amount"
              disabled
              onPress={() => {}}
            />
            <Text style={styles.footerNote}>
              Enter the account number and bank — we’ll check the name automatically before you can
              continue.
            </Text>
          </View>
        )}

        {verified && stage === 'details' && (
          <Button
            testID="continue-to-amount"
            label="Continue to amount"
            onPress={() => {
              setShowAmount(true);
              setError('');
            }}
          />
        )}

        {verified && stage === 'review' && destinationBeneficiaryId && pricing && (
          <View style={styles.resultCard} testID="transfer-review">
            <Text style={styles.resultTitle}>Review</Text>
            <Text style={styles.fixtureLabel} testID="quote-source">
              {pricing.pricingSource === 'APPROVED_RULE'
                ? 'Live quote — server-priced from the approved fee rule.'
                : pricing.pricingSource === 'NO_FEE_RULE'
                  ? 'Live quote — no fee rule is configured, so no fee is charged.'
                  : 'Live quote — pricing could not be confirmed.'}
            </Text>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Recipient</Text>
              <Text style={styles.reviewValue} testID="review-recipient">
                {selectedName}
              </Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Bank</Text>
              <Text style={styles.reviewValue}>
                {selectedBank?.bankName} · {maskAccount(accountNumber)}
              </Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Amount</Text>
              <Text style={styles.reviewValue}>{money(pricing.principalMinor)}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Fee</Text>
              <Text style={styles.reviewValue} testID="quote-fee">
                {money(pricing.feeMinor)}
              </Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>VAT</Text>
              <Text style={styles.reviewValue} testID="quote-vat">
                {money(pricing.vatMinor)}
              </Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewTotalLabel}>Total</Text>
              <Text style={styles.reviewTotalValue} testID="quote-total">
                {money(pricing.totalDebitMinor)}
              </Text>
            </View>
            {existingDestination ? (
              <Text style={styles.footerNote} testID="save-note">
                Saved recipient — this transfer does not change its saving preference.
              </Text>
            ) : (
              <Button
                testID="save-recipient-toggle"
                label={saveRecipient ? 'Save recipient: on' : 'Save recipient: off'}
                variant={saveRecipient ? 'secondary' : 'outline'}
                size="small"
                accessibilityRole="checkbox"
                accessibilityState={{ checked: saveRecipient }}
                disabled={submitting}
                onPress={() => void changeSavePreference(!saveRecipient)}
              />
            )}
            <Text style={styles.label}>Transaction PIN</Text>
            <TextInput
              testID="bank-pin"
              accessibilityLabel="Transaction PIN"
              style={styles.input}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={12}
              placeholder="Enter your transaction PIN"
              placeholderTextColor={theme.colors.neutral.gray}
              value={pin}
              onChangeText={setPin}
            />
            <Button
              testID="bank-confirm"
              label="Confirm transfer"
              loading={submitting}
              disabled={submitting || reviewBusy}
              onPress={() => void submit()}
            />
            <Text style={styles.footerNote}>
              Your PIN authorises the exact total above. The funds are reserved first; the bank
              confirms payment separately, and you can track the transfer afterwards.
            </Text>
            <Button
              label="Back to details"
              variant="outline"
              size="small"
              disabled={submitting}
              onPress={() => {
                setStage('details');
                setPin('');
                setError('');
              }}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  amountContent: { flexGrow: 1, padding: 20, gap: 24 },
  amountRecipient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    backgroundColor: theme.colors.board.mint,
    borderRadius: 16,
  },
  amountAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.colors.board.mintLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountInitials: {
    fontSize: 20,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  amountLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.board.ink,
  },
  amountInput: {
    borderWidth: 1.5,
    borderColor: theme.colors.board.green,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 24,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  amountChips: { flexDirection: 'row', gap: 6, marginTop: 12 },
  amountChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mint,
  },
  amountChipSelected: { backgroundColor: theme.colors.board.green },
  amountChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  amountChipTextSelected: { color: theme.colors.neutral.white },
  amountActions: { marginTop: 'auto', gap: 8, paddingTop: 20 },
  title: { fontSize: 24, fontWeight: '800', color: theme.colors.board.ink },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: '600', color: theme.colors.neutral.slate },
  input: {
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: theme.colors.board.ink,
    backgroundColor: theme.colors.neutral.white,
  },
  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: theme.colors.neutral.white,
  },
  selectorText: { fontSize: 16, color: theme.colors.board.ink },
  selectorPlaceholder: { color: theme.colors.neutral.gray },
  picker: {
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: 12,
    gap: 8,
    backgroundColor: theme.colors.neutral.offWhite,
  },
  pickerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.board.ink,
    marginBottom: 4,
  },
  pickerIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexShrink: 1,
  },
  pickerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mint,
  },
  pickerInitial: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.board.green,
  },
  pickerList: { maxHeight: 240 },
  pickerRow: { gap: 6, alignItems: 'flex-start', paddingVertical: 6 },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.board.hairline,
  },
  pickerItemText: { fontSize: 15, color: theme.colors.board.ink },
  pickerMuted: {
    fontSize: 13,
    color: theme.colors.neutral.slate,
    flexShrink: 1,
  },
  resultCard: {
    borderRadius: 16,
    padding: 16,
    gap: 6,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    backgroundColor: theme.colors.neutral.white,
  },
  resultChecking: {
    backgroundColor: theme.colors.board.mintChip,
    borderColor: theme.colors.board.mintLine,
    alignItems: 'flex-start',
  },
  resultVerified: {
    backgroundColor: theme.colors.board.mint,
    borderColor: theme.colors.board.mintLine,
  },
  resultError: {
    backgroundColor: theme.colors.feedback?.errorLight ?? '#FEE2E2',
    borderColor: theme.colors.feedback?.error ?? '#EF4444',
  },
  verifiedBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: theme.colors.board.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  resultBody: {
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.neutral.slate,
  },
  verifiedName: {
    fontSize: 20,
    fontWeight: '800',
    color: theme.colors.board.ink,
    marginTop: 4,
  },
  verifiedMeta: { fontSize: 13, color: theme.colors.neutral.slate },
  section: { gap: 8 },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.board.hairline,
  },
  savedAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.board.mintSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedInitials: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.board.greenDeep,
  },
  savedText: { flex: 1, gap: 2 },
  savedName: { fontSize: 15, fontWeight: '600', color: theme.colors.board.ink },
  savedMeta: { fontSize: 12, color: theme.colors.neutral.slate },
  footer: { gap: 8, marginTop: 8 },
  footerNote: {
    fontSize: 12,
    lineHeight: 17,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 13,
    color: theme.colors.feedback.error,
    fontWeight: '600',
  },
  hintText: { fontSize: 12, lineHeight: 17, color: theme.colors.neutral.slate },
  fixtureLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.surface.goldInk,
    backgroundColor: theme.colors.board.cream,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  reviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  reviewLabel: { fontSize: 13, color: theme.colors.neutral.slate },
  reviewValue: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.board.ink,
  },
  reviewTotalLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  reviewTotalValue: {
    fontSize: 14,
    fontWeight: '800',
    color: theme.colors.board.ink,
  },
});
