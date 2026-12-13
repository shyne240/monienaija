import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { RootStackParamList } from '../../navigation/types';
import { Button } from '../../components/Button';
import { BankDirectoryApi, type BankDirectoryEntry } from '../../services/bank-directory';
import { BankWithdrawalApi, type BankBeneficiary } from '../../services/bank-withdrawal';
import { ApiClient, ApiError, NetworkError } from '../../services/api-client';
import {
  FIXTURE_CONFIRM_NOTE,
  FIXTURE_FEE_MINOR,
  FIXTURE_QUOTE_LABEL,
  FIXTURE_VAT_MINOR,
  fixtureTotalMinor,
} from './bank-transfer-fixture-quote';

type Props = NativeStackScreenProps<RootStackParamList, 'BankTransfer'>;

/**
 * ARENA 20 — F05/F09/F06 To Banks entry with AUTOMATIC verification.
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
 */

type LookupState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'verified'; accountName: string }
  | { phase: 'notFound' }
  | { phase: 'unavailable' };

const ACCOUNT_RE = /^\d{10}$/;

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
  return `₦${v.slice(0, -2)}.${v.slice(-2)}`;
}

export function BankTransferScreen(_props: Props) {
  const [accountNumber, setAccountNumber] = useState('');
  const [banks, setBanks] = useState<BankDirectoryEntry[]>([]);
  const [directoryState, setDirectoryState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [bankQuery, setBankQuery] = useState('');
  const [selectedBank, setSelectedBank] = useState<BankDirectoryEntry | null>(null);
  const [saved, setSaved] = useState<BankBeneficiary[]>([]);
  const [lookup, setLookup] = useState<LookupState>({ phase: 'idle' });
  const [selectedName, setSelectedName] = useState<string | null>(null);
  /**
   * Recent external destinations from the customer's own history. The transactions projection
   * never exposes full bank account numbers (last four + bank only), so a Recent row preselects
   * the bank and shows the last-four hint; the full number is always typed by the customer.
   */
  const [recent, setRecent] = useState<
    Array<{ key: string; display: string; bankCode: string | null; last4: string | null }>
  >([]);
  const [recentHint, setRecentHint] = useState<string | null>(null);
  /** Amount → review presentation stages (fixture-labeled; execution is not wired). */
  const [stage, setStage] = useState<'details' | 'review'>('details');
  const [amount, setAmount] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  // Monotonic token: every lookup records the key it was issued for; responses for a different
  // (account, bank) pair — or an older request for the same pair — are discarded.
  const requestSeq = useRef(0);
  const inFlightKey = useRef<string | null>(null);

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
      .then((items) => setSaved(items))
      .catch(() => setSaved([]));
  }, []);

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

  useEffect(() => {
    // Identity is cleared the moment the account or bank changes — a verified name is never
    // carried across a different destination.
    setSelectedName(null);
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
      .then((result) => {
        if (seq !== requestSeq.current) return; // stale / out-of-order response
        inFlightKey.current = null;
        if (result.outcome === 'RESOLVED' && result.accountName) {
          setLookup({ phase: 'verified', accountName: result.accountName });
          setSelectedName(result.accountName);
        } else if (result.outcome === 'NOT_FOUND') {
          setLookup({ phase: 'notFound' });
        } else {
          setLookup({ phase: 'unavailable' });
        }
      })
      .catch((error) => {
        if (seq !== requestSeq.current) return;
        inFlightKey.current = null;
        // Network failures and server outages are "could not check" — never a no-match.
        if (error instanceof ApiError || error instanceof NetworkError) {
          setLookup({ phase: 'unavailable' });
        } else {
          setLookup({ phase: 'unavailable' });
        }
      });
  }, [lookupKey, accountNumber]);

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

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>To Banks</Text>
        {!!error && (
          <Text style={styles.errorText} testID="bank-error">
            {error}
          </Text>
        )}

        <View style={styles.field}>
          <Text style={styles.label}>Recipient’s account number</Text>
          <TextInput
            testID="bank-account-number"
            style={styles.input}
            keyboardType="number-pad"
            maxLength={10}
            placeholder="Enter recipient’s account number"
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
                <TextInput
                  testID="bank-search"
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
                      style={styles.pickerItem}
                      onPress={() => chooseBank(bank)}
                    >
                      <Text style={styles.pickerItemText}>{bank.bankName}</Text>
                      {selectedBank?.bankCode === bank.bankCode && (
                        <Feather name="check" size={16} color={theme.colors.board.green} />
                      )}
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
                inFlightKey.current = null;
                requestSeq.current += 1;
                setLookup({ phase: 'idle' });
                // Re-issue by nudging the effect with the same key.
                setAccountNumber((value) => value);
                setSelectedBank((bank) => (bank ? { ...bank } : null));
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

        {saved.length > 0 && (
          <View style={styles.section} testID="saved-section">
            <Text style={styles.sectionTitle}>Saved</Text>
            {saved
              .filter(
                (beneficiary) =>
                  !accountNumber ||
                  (beneficiary.receivingNumber ?? '').replace(/\D/g, '').startsWith(accountNumber),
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
          <View style={styles.field} testID="bank-amount-stage">
            <Text style={styles.label}>Amount in NGN</Text>
            <TextInput
              testID="bank-amount"
              style={styles.input}
              keyboardType="decimal-pad"
              placeholder="Enter amount"
              placeholderTextColor={theme.colors.neutral.gray}
              value={amount}
              onChangeText={(text) => {
                setAmount(text);
                setError('');
              }}
            />
            <Button
              testID="review-transfer"
              label="Review transfer"
              onPress={() => {
                const amountMinor = minor(amount);
                if (!amountMinor) {
                  setError('Enter an amount greater than zero, with at most two decimal places.');
                  return;
                }
                setError('');
                setStage('review');
              }}
            />
            <Text style={styles.footerNote}>
              {selectedName ? `${selectedName} is confirmed. ` : ''}Review shows a clearly labeled
              fixture preview — no bank quote is connected yet.
            </Text>
          </View>
        )}

        {verified && stage === 'review' && (
          <View style={styles.resultCard} testID="fixture-review">
            <Text style={styles.resultTitle}>Review</Text>
            <Text style={styles.fixtureLabel} testID="fixture-quote-label">
              {FIXTURE_QUOTE_LABEL}
            </Text>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Amount:</Text>
              <Text style={styles.reviewValue}>{money(minor(amount) ?? '0')}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Fee (fixture):</Text>
              <Text style={styles.reviewValue}>{money(FIXTURE_FEE_MINOR)}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>VAT (fixture):</Text>
              <Text style={styles.reviewValue}>{money(FIXTURE_VAT_MINOR)}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewTotalLabel}>Total debit (fixture):</Text>
              <Text style={styles.reviewTotalValue}>
                {money(fixtureTotalMinor(minor(amount) ?? '0'))}
              </Text>
            </View>
            <Text style={styles.label}>Transaction PIN</Text>
            <TextInput
              testID="bank-pin"
              style={styles.input}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={4}
              placeholder="Enter your 4-digit PIN"
              placeholderTextColor={theme.colors.neutral.gray}
              value={pin}
              onChangeText={setPin}
            />
            <Button testID="bank-confirm" label="Confirm transfer" disabled onPress={() => {}} />
            <Text style={styles.footerNote}>{FIXTURE_CONFIRM_NOTE}</Text>
            <Button
              label="Back to details"
              variant="outline"
              size="small"
              onPress={() => setStage('details')}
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
  pickerList: { maxHeight: 240 },
  pickerRow: { gap: 8, alignItems: 'flex-start', paddingVertical: 6 },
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
  pickerMuted: { fontSize: 13, color: theme.colors.neutral.slate, flexShrink: 1 },
  resultCard: {
    borderRadius: 16,
    padding: 16,
    gap: 6,
    borderWidth: 1,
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
  resultTitle: { fontSize: 16, fontWeight: '700', color: theme.colors.board.ink },
  resultBody: { fontSize: 13, lineHeight: 18, color: theme.colors.neutral.slate },
  verifiedName: { fontSize: 20, fontWeight: '800', color: theme.colors.board.ink, marginTop: 4 },
  verifiedMeta: { fontSize: 13, color: theme.colors.neutral.slate },
  section: { gap: 8 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: theme.colors.board.ink },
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
  savedInitials: { fontSize: 13, fontWeight: '700', color: theme.colors.board.greenDeep },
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
  errorText: { fontSize: 13, color: theme.colors.feedback.error, fontWeight: '600' },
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
  },
  reviewRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 },
  reviewLabel: { fontSize: 13, color: theme.colors.neutral.slate },
  reviewValue: { fontSize: 13, fontWeight: '600', color: theme.colors.board.ink },
  reviewTotalLabel: { fontSize: 14, fontWeight: '700', color: theme.colors.board.ink },
  reviewTotalValue: { fontSize: 14, fontWeight: '800', color: theme.colors.board.ink },
});
