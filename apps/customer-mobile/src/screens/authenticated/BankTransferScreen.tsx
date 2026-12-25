import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { limitRefusal } from '../../utils/limit-refusal';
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
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { RootStackParamList } from '../../navigation/types';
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
import { useStepBack } from '../../hooks/use-step-back';
import { useRecipientBook, type RecipientRow } from '../../services/recipient-book';
import { BankDirectoryApi, type BankDirectoryEntry } from '../../services/bank-directory';
import {
  BankWithdrawalApi,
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

// eslint-disable-next-line @typescript-eslint/no-require-imports
const brandIcon = require('../../../assets/brand/current-icon.png');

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
  return `••••\u00a0${account.slice(-4)}`;
}
function newIdempotencyKey(): string {
  return `bank-transfer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * "To Banks" also reaches MonieNaija accounts. Choosing it hands the number to the ordinary
 * MonieNaija transfer, so there is one wallet-to-wallet journey and not a second copy here.
 */
const MONIENAIJA: BankDirectoryEntry = {
  bankCode: 'MONIENAIJA',
  bankName: 'MonieNaija',
  shortName: 'MonieNaija',
  nipSupported: false,
  status: 'ACTIVE',
};

/** The PIN is checked before anything is reserved, so this refusal means nothing was sent. */
function isWrongPin(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    /invalid customer pin|pin verification failed/i.test(error.message)
  );
}

export function BankTransferScreen({ navigation }: Props) {
  const [accountNumber, setAccountNumber] = useState('');
  const [banks, setBanks] = useState<BankDirectoryEntry[]>([]);
  const [directoryState, setDirectoryState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [bankQuery, setBankQuery] = useState('');
  const [selectedBank, setSelectedBank] = useState<BankDirectoryEntry | null>(null);
  const { width } = useWindowDimensions();
  const book = useRecipientBook();
  const [walletsReadFailed, setWalletsReadFailed] = useState(false);
  const [lookup, setLookup] = useState<LookupState>({ phase: 'idle' });
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [wallets, setWallets] = useState<WalletSummary[]>([]);
  const [recentHint, setRecentHint] = useState<string | null>(null);
  const [stage, setStage] = useState<'details' | 'review'>('details');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [showAmount, setShowAmount] = useState(false);
  const [pinStep, setPinStep] = useState(false);
  const [error, setError] = useState('');
  /** F06 "Save recipient (optional)" — applies to a NEW binding only; off until the customer turns it on. */
  const [saveRecipient, setSaveRecipient] = useState(false);
  const [destinationBeneficiaryId, setDestinationBeneficiaryId] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [pricing, setPricing] = useState<BankTransferPricing | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const stepBack = () => {
    // Keep the resolved destination frozen while a request is in flight.
    if (reviewBusy || submitting) return;
    setError('');
    if (stage === 'review' && pinStep) setPinStep(false);
    else if (stage === 'review') {
      setStage('details');
      setShowAmount(true);
    } else if (showAmount) setShowAmount(false);
    else setAccountNumber('');
  };
  const [result, setResult] = useState<InitiateBankWithdrawalResult | null>(null);
  useLayoutEffect(() => {
    // v8: p70/p71 entry/bank-picker 'To Banks'; p72 verified recipient
    // 'Confirm bank recipient'; p25 amount 'Transfer'; p14 review
    // 'Review transfer' (PIN entry shares the review screen here).
    navigation.setOptions?.({
      title: result
        ? 'Transfer'
        : stage === 'review'
          ? pinStep
            ? 'Transaction PIN'
            : 'Review transfer'
          : showAmount
            ? 'Transfer'
            : lookup.phase === 'verified'
              ? width < 350
                ? 'Confirm recipient'
                : 'Confirm bank recipient'
              : 'To Banks',
    });
  }, [navigation, showAmount, stage, lookup.phase, pinStep, result, width]);
  const [authorizedAmount, setAuthorizedAmount] = useState('0');
  useStepBack(
    navigation,
    !result && (stage === 'review' || showAmount || lookup.phase === 'verified') ? stepBack : null,
  );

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
    } catch {
      /* The server check still protects this attempt. */
    }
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

  const complete = ACCOUNT_RE.test(accountNumber);
  const toMonieNaija = selectedBank?.bankCode === MONIENAIJA.bankCode;
  const lookupKey =
    complete && selectedBank && !toMonieNaija ? `${accountNumber}:${selectedBank.bankCode}` : null;

  /** Any destination change discards the execution binding and quote along with the identity. */
  const resetExecutionState = useCallback(() => {
    setDestinationBeneficiaryId(null);
    setPricing(null);
    setResult(null);
    setSaveRecipient(false);
    setPinStep(false);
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

  useEffect(() => {
    if (!complete || !toMonieNaija) return;
    // Clear the choice first: coming back must land on the entry step, not bounce forward again.
    setSelectedBank(null);
    navigation.navigate('SendMoney', { identifier: accountNumber });
  }, [complete, toMonieNaija, accountNumber, navigation]);

  const chooseBank = (bank: BankDirectoryEntry) => {
    setSelectedBank(bank);
    setBankPickerOpen(false);
    setBankQuery('');
    setStage('details');
    setAmount('');
  };

  /** Fill in everything the customer's own records hold; they only type what is missing. */
  const chooseRecipient = (row: RecipientRow) => {
    setStage('details');
    setAmount('');
    setBankPickerOpen(false);
    if (!row.bankCode) {
      navigation.navigate('SendMoney', { identifier: row.number ?? '' });
      return;
    }
    const bank = banks.find((entry) => entry.bankCode === row.bankCode) ?? null;
    setSelectedBank(bank);
    // A stored bank missing from the current directory is never guessed.
    if (!bank) setBankPickerOpen(true);
    setAccountNumber(row.number ?? '');
    setRecentHint(
      row.number ? null : `Type the full account number for ${row.name}, ending ${row.last4}.`,
    );
  };
  const bankName = (code: string | null) =>
    code ? (banks.find((bank) => bank.bankCode === code)?.shortName ?? 'Bank') : 'MonieNaija';

  const allBanks = [MONIENAIJA, ...banks];
  const filteredBanks = bankQuery.trim()
    ? allBanks.filter((b) => {
        const q = bankQuery.trim().toLowerCase();
        return (
          b.bankName.toLowerCase().includes(q) ||
          b.shortName.toLowerCase().includes(q) ||
          b.bankCode.toLowerCase().includes(q)
        );
      })
    : allBanks;

  const verified = lookup.phase === 'verified';

  /** An already-verified Saved recipient for the exact typed destination. */
  const existingDestination = useMemo(
    () =>
      verified && selectedBank
        ? (book.known.find(
            (row) => row.bankCode === selectedBank.bankCode && row.number === accountNumber,
          )?.saved ?? null)
        : null,
    [verified, selectedBank, book.known, accountNumber],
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

  /** Continue from F06. A record the customer kept unsaved earlier can be saved now. */
  const continueToAmount = () => {
    setShowAmount(true);
    setError('');
    if (!saveRecipient || !existingDestination || existingDestination.saved !== false) return;
    ApiClient.patch(`/customers/me/banking/beneficiaries/${existingDestination.id}`, {
      saved: true,
    })
      .then(book.reload)
      .catch(() =>
        setError('This recipient could not be saved. You can still continue with the transfer.'),
      );
  };

  const submit = async (pin: string) => {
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
      } catch {
        /* The server check still protects this attempt. */
      }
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
          totalDebitMinor: pricing?.totalDebitMinor,
          pin,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        effectiveIdempotencyKey,
      );
      setAuthorizedAmount(parsed);
      setResult(initiated);
      try {
        await clearPendingBankWithdrawalIntent(customerIdForRecovery);
      } catch {
        /* The server check still protects this attempt. */
      }
    } catch (caught: unknown) {
      const status = caught instanceof ApiError ? caught.status : 0;
      if (isWrongPin(caught)) {
        try {
          if (!restoredIntent && !staleIntent)
            await clearPendingBankWithdrawalIntent(customerIdForRecovery);
        } catch {
          /* The server check still protects this attempt. */
        }
        setError(
          'That PIN was not accepted. Nothing was sent. Check your PIN and try again; too many wrong tries will lock it.',
        );
      } else if (limitRefusal(caught)) {
        try {
          await clearPendingBankWithdrawalIntent(customerIdForRecovery);
        } catch {
          /* The server check still protects this attempt. */
        }
        setError(limitRefusal(caught)!);
      } else if (status === 401 || status === 403) {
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
    setNote('');
    setError('');
    setSelectedName(null);
    book.reload();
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
    const [headline, body] =
      result.state === 'RESERVED'
        ? // Reserved and queued. Only the bank confirming it makes this a completed payment.
          [
            'Transfer sent for processing',
            'The amount is set aside in your wallet. We’ll confirm once the bank completes it.',
          ]
        : result.state === 'SETTLED'
          ? ['Transfer completed', 'The bank confirmed this transfer.']
          : ['Transfer not completed', 'The money is back in your wallet.'];
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        testID="bank-transfer-result"
      >
        <View style={styles.resultHero}>
          <View style={styles.resultIcon}>
            <Feather
              name={
                result.state === 'RELEASED' ? 'x' : result.state === 'SETTLED' ? 'check' : 'clock'
              }
              size={26}
              color={theme.colors.neutral.white}
            />
          </View>
          <Text
            style={styles.resultTitle}
            testID="bank-transfer-result-title"
            accessibilityRole="header"
          >
            {headline}
          </Text>
          <Text style={styles.resultAmount}>{money(authorizedAmount)}</Text>
          <Text style={styles.resultBody}>{body}</Text>
        </View>
        {selectedName && selectedBank ? (
          <RecipientSummary
            name={selectedName}
            detail={`${selectedBank.bankName} · ${maskAccount(accountNumber)}`}
          />
        ) : null}
        <View style={styles.referenceCard}>
          <Text style={styles.referenceLabel}>Reference</Text>
          <Text style={styles.referenceValue} selectable>
            {result.paymentReference ?? result.operationReference ?? result.commitmentId}
          </Text>
        </View>
        {result.replayed && (
          <Text style={styles.footerNote}>
            This is the transfer you already submitted. It was not sent twice.
          </Text>
        )}
        {!trackable && (
          <Text style={styles.footerNote}>
            Check your transaction history before making another transfer.
          </Text>
        )}
        <View style={styles.footer}>
          {trackable && (
            <Button
              testID="track-transfer"
              label="Track this transfer"
              onPress={() =>
                navigation.navigate('TransferStatus', {
                  operationReference: result.operationReference as string,
                })
              }
            />
          )}
          <Button label="Make another transfer" variant="outline" onPress={resetAll} />
          <Button label="Back to Home" variant="text" onPress={() => navigation.navigate('Home')} />
        </View>
      </ScrollView>
    );
  }

  // The amount step is only reachable for the current resolved (account, bank) pair.
  // Changing recipient returns to the original entry/lookup flow; review still performs the
  // existing server-side beneficiary and pricing checks.
  const recipientDetail = `${selectedBank?.bankName ?? 'Bank'} · ${maskAccount(accountNumber)}`;
  if (showAmount && verified && selectedBank && selectedName && stage === 'details') {
    return (
      <AmountStep
        testIDPrefix="bank"
        note={note}
        onNote={setNote}
        name={selectedName}
        detail={recipientDetail}
        amount={amount}
        onAmount={(raw) => {
          setAmount(raw);
          setError('');
        }}
        error={error}
        busy={reviewBusy}
        onReview={() => void openReview()}
        onChangeRecipient={() => {
          setShowAmount(false);
          setError('');
        }}
      />
    );
  }

  if (verified && stage === 'review' && destinationBeneficiaryId && pricing && selectedName) {
    if (pinStep)
      return (
        <PinStep
          testIDPrefix="bank"
          hint={`${money(pricing.totalDebitMinor)} to ${selectedName}`}
          busy={submitting}
          error={error}
          onComplete={(secret) => void submit(secret)}
        />
      );
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        testID="transfer-review"
      >
        <RecipientSummary name={selectedName} detail={recipientDetail} testID="review-recipient" />
        <TransferBreakdown
          note={note}
          amountMinor={pricing.principalMinor}
          feeMinor={pricing.feeMinor}
          vatMinor={pricing.vatMinor}
          totalMinor={pricing.totalDebitMinor}
        />
        {!!error && (
          <Text style={styles.errorText} testID="bank-error" accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={styles.footer}>
          <Button
            testID="bank-confirm"
            label="Authorize transfer"
            disabled={reviewBusy}
            onPress={() => {
              setError('');
              setPinStep(true);
            }}
          />
        </View>
      </ScrollView>
    );
  }

  // F06: the bank confirmed the name. The customer checks it before any amount is entered.
  if (verified && selectedBank && selectedName) {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        testID="lookup-verified"
      >
        <FoundNotice title="Account verified" body="Confirm the name and bank before sending." />
        <RecipientSummary name={selectedName} detail={recipientDetail} />
        <View style={styles.detailCard}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Bank</Text>
            <Text style={styles.detailValue}>{selectedBank.bankName}</Text>
          </View>
          <View style={[styles.detailRow, styles.detailDivider]}>
            <Text style={styles.detailLabel}>Account number</Text>
            <Text style={styles.detailValue}>{maskAccount(accountNumber)}</Text>
          </View>
        </View>
        {existingDestination && existingDestination.saved !== false ? null : (
          <SaveRecipientSwitch value={saveRecipient} onChange={setSaveRecipient} />
        )}
        {!!error && (
          <Text style={styles.errorText} testID="bank-error" accessibilityRole="alert">
            {error}
          </Text>
        )}
        <View style={styles.footer}>
          <Button
            testID="continue-to-amount"
            label="Continue to amount"
            onPress={continueToAmount}
          />
          <Button
            label="Change account"
            variant="outline"
            onPress={() => {
              setAccountNumber('');
              setError('');
            }}
          />
        </View>
      </ScrollView>
    );
  }

  const failed = lookup.phase === 'notFound' || lookup.phase === 'unavailable';
  return (
    <RecipientEntry
      numberLabel="Recipient’s account number"
      numberPlaceholder="Enter account number"
      numberTestID="bank-account-number"
      number={accountNumber}
      onNumber={(digits) => {
        setAccountNumber(digits);
        setStage('details');
        setAmount('');
        setRecentHint(null);
      }}
      hint={recentHint ?? 'Enter their account number, search, or choose a recipient below.'}
      searchPlaceholder="Search name, bank or account number"
      book={book}
      describe={(row) => `${bankName(row.bankCode)} · ••••\u00a0${row.last4}`}
      onPick={chooseRecipient}
      onViewRecent={() => navigation.navigate('Transactions')}
      onViewSaved={() => navigation.navigate('SavedBeneficiaries')}
      notice={
        <>
          {!!error && (
            <Text style={styles.errorText} testID="bank-error" accessibilityRole="alert">
              {error}
            </Text>
          )}
          {(staleIntent || restoredIntent) && !error ? (
            <View style={styles.recoveryCard} testID="stale-recovery-banner">
              <Text style={styles.resultTitle}>Unconfirmed transfer</Text>
              <Text style={styles.recoveryBody}>
                {restoredIntent
                  ? `${money(restoredIntent.amountMinor)} on ${new Date(
                      restoredIntent.createdAt,
                    ).toLocaleDateString()} may still be processing.`
                  : 'A previous transfer may still be processing.'}
              </Text>
              <Button
                testID="stale-clear"
                label="Dismiss after checking it is finished"
                variant="outline"
                size="small"
                onPress={() => void handleClearStale()}
              />
            </View>
          ) : null}
        </>
      }
      selector={
        <View>
          <TouchableOpacity
            testID="bank-picker-toggle"
            accessibilityRole="button"
            accessibilityLabel={selectedBank ? `Bank: ${selectedBank.bankName}` : 'Select bank'}
            accessibilityState={{ expanded: bankPickerOpen }}
            style={styles.selector}
            onPress={() => setBankPickerOpen((open) => !open)}
          >
            <MaterialCommunityIcons
              name="bank-outline"
              size={22}
              color={theme.colors.board.green}
            />
            <View style={styles.selectorCopy}>
              <Text style={styles.selectorTitle}>
                {selectedBank ? selectedBank.bankName : 'Select bank'}
              </Text>
              <Text style={styles.selectorHint}>
                {selectedBank ? 'Tap to change bank' : 'Choose the recipient’s bank'}
              </Text>
            </View>
            <Feather
              name={bankPickerOpen ? 'chevron-down' : 'chevron-right'}
              size={20}
              color={theme.colors.board.green}
            />
          </TouchableOpacity>
          {bankPickerOpen && (
            <View style={styles.picker}>
              <Text style={styles.pickerTitle}>Select bank</Text>
              <View style={styles.pickerSearch}>
                <Feather name="search" size={18} color={theme.colors.neutral.slate} />
                <TextInput
                  testID="bank-search"
                  accessibilityLabel="Search banks"
                  style={styles.pickerInput}
                  placeholder="Search banks"
                  placeholderTextColor={theme.colors.neutral.slate}
                  value={bankQuery}
                  onChangeText={setBankQuery}
                />
              </View>
              <ScrollView
                style={styles.pickerList}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
              >
                {filteredBanks.map((bank) => (
                  <TouchableOpacity
                    key={bank.bankCode}
                    testID={`bank-option-${bank.bankCode}`}
                    accessibilityRole="button"
                    accessibilityLabel={bank.bankName}
                    accessibilityState={{ selected: selectedBank?.bankCode === bank.bankCode }}
                    style={styles.pickerItem}
                    onPress={() => chooseBank(bank)}
                  >
                    <View style={styles.pickerAvatar}>
                      {bank.bankCode === MONIENAIJA.bankCode ? (
                        <Image source={brandIcon} style={styles.pickerBrand} />
                      ) : (
                        <Text style={styles.pickerInitial}>
                          {bank.bankName.slice(0, 1).toUpperCase()}
                        </Text>
                      )}
                    </View>
                    <Text style={styles.pickerItemText}>{bank.bankName}</Text>
                    <Feather
                      name={selectedBank?.bankCode === bank.bankCode ? 'check' : 'chevron-right'}
                      size={18}
                      color={theme.colors.board.green}
                    />
                  </TouchableOpacity>
                ))}
                {filteredBanks.length === 0 && (
                  <Text style={styles.pickerMuted}>No banks match your search.</Text>
                )}
              </ScrollView>
              {directoryState === 'loading' && (
                <Text style={styles.pickerMuted}>Loading banks…</Text>
              )}
              {directoryState === 'error' && (
                <View style={styles.pickerRetry}>
                  <Text style={styles.pickerMuted}>The bank list couldn’t be loaded.</Text>
                  <Button label="Retry" variant="outline" size="small" onPress={loadDirectory} />
                </View>
              )}
            </View>
          )}
        </View>
      }
      status={
        bankPickerOpen ? (
          <></>
        ) : lookup.phase === 'checking' ? (
          <View
            style={styles.checkingRow}
            testID="lookup-checking"
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator size="small" color={theme.colors.board.green} />
            <Text style={styles.recoveryBody}>Checking this account…</Text>
          </View>
        ) : lookup.phase === 'notFound' ? (
          <NoMatchNotice
            testID="lookup-not-found"
            title="Account not found"
            body={`Check the account number and bank, then try again.`}
          />
        ) : lookup.phase === 'unavailable' ? (
          <UnavailableNotice testID="lookup-unavailable" />
        ) : undefined
      }
      footer={
        failed && !bankPickerOpen ? (
          <>
            {lookup.phase === 'unavailable' ? (
              <Button
                label="Try again"
                onPress={() => {
                  // Same destination, deliberately asked again.
                  inFlightKey.current = null;
                  setLookup({ phase: 'idle' });
                  setRetryNonce((value) => value + 1);
                }}
              />
            ) : (
              <Button label="Check another number" onPress={() => setAccountNumber('')} />
            )}
            <Button
              label="Back to Home"
              variant="outline"
              onPress={() => navigation.navigate('Home')}
            />
          </>
        ) : (
          <Button testID="continue-to-amount" label="Continue" disabled />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { flexGrow: 1, padding: 20, gap: 18 },
  footer: { marginTop: 'auto', paddingTop: 12, gap: 10 },
  footerNote: { fontSize: 13, lineHeight: 19, color: theme.colors.neutral.slate },
  errorText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: theme.colors.feedback.error,
  },
  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    borderRadius: 14,
    paddingHorizontal: 16,
  },
  selectorCopy: { flex: 1, gap: 2 },
  selectorTitle: { fontSize: 15, fontWeight: '700', color: theme.colors.board.greenDeep },
  selectorHint: { fontSize: 12, color: theme.colors.neutral.slate },
  picker: {
    marginTop: 12,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 20,
    backgroundColor: theme.colors.neutral.white,
  },
  pickerTitle: { fontSize: 18, fontWeight: '700', color: theme.colors.board.ink },
  pickerSearch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 24,
    paddingHorizontal: 16,
  },
  pickerInput: {
    flex: 1,
    minHeight: 46,
    padding: 0,
    fontSize: 15,
    color: theme.colors.board.ink,
  },
  pickerList: { maxHeight: 320 },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 60,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.board.hairline,
  },
  pickerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mint,
  },
  pickerBrand: { width: 34, height: 34, borderRadius: 9 },
  pickerInitial: { fontSize: 15, fontWeight: '700', color: theme.colors.board.greenDeep },
  pickerItemText: { flex: 1, fontSize: 15, fontWeight: '600', color: theme.colors.board.ink },
  pickerMuted: { fontSize: 13, lineHeight: 19, color: theme.colors.neutral.slate },
  pickerRetry: { gap: 8, alignItems: 'flex-start' },
  checkingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  detailCard: {
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 16,
    paddingHorizontal: 16,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 54,
  },
  detailDivider: { borderTopWidth: 1, borderTopColor: theme.colors.board.hairline },
  detailLabel: { fontSize: 14, color: theme.colors.neutral.slate },
  detailValue: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'right',
    color: theme.colors.board.ink,
  },
  recoveryCard: {
    alignItems: 'flex-start',
    gap: 8,
    padding: 16,
    borderRadius: 16,
    backgroundColor: theme.colors.board.cream,
  },
  recoveryBody: { fontSize: 13, lineHeight: 19, color: theme.colors.neutral.slate },
  resultHero: {
    alignItems: 'center',
    gap: 10,
    padding: 22,
    borderRadius: 20,
    backgroundColor: theme.colors.board.mint,
  },
  resultIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.green,
  },
  resultTitle: {
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  resultAmount: { fontSize: 32, fontWeight: '700', color: theme.colors.board.ink },
  resultBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    color: theme.colors.neutral.slate,
  },
  referenceCard: {
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  referenceLabel: { fontSize: 13, color: theme.colors.neutral.slate },
  referenceValue: { fontSize: 14, fontWeight: '600', color: theme.colors.board.ink },
});
