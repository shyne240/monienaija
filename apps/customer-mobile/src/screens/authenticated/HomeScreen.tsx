import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';

import { theme } from '../../theme';
import { TabBar } from '../../components/TabBar';
import { LoadingState } from '../../components/LoadingState';
import { BrandWordmark } from '../../components/BrandWordmark';
import { Button } from '../../components/Button';
import { StatusBadge } from '../../components/StatusBadge';
import { TransactionRow } from '../../components/TransactionRow';
import {
  CustomerAccountApi,
  type CustomerDashboard,
  type CustomerKycProjection,
} from '../../services/customer-account';
import {
  CustomerActivationApi,
  activationIdempotencyKey,
  type CustomerActivationView,
} from '../../services/customer-activation';
import { useMoneyAlerts } from '../../services/money-alerts';
import { SecureStorage } from '../../services/secure-storage';
import { mapTransactionToRow } from '../../services/transfer-view';
import {
  HIDDEN_BALANCE,
  formatMinor,
  greetingFor,
  kycPathwayCopy,
  KYC_LEVEL_LABELS,
  KYC_STATUS_LABELS,
} from '../../services/presentation';
import { RootStackParamList } from '../../navigation/types';
import { FingerprintCard } from '../../components/FingerprintCard';
import { useAuthStore } from '../../store/auth-store';

const HIDE_BALANCE_KEY = 'home.hide-balance';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Home'>;

/**
 * ARENA 4 — customer banking dashboard.
 *
 * Reads the authenticated, ownership-scoped `GET /customers/me/dashboard` projection (identity,
 * profile, wallets + balances, receiving identity and the five most recent unified transactions)
 * plus the customer-safe KYC projection. Every figure displayed is a value the backend returned:
 * there is no placeholder balance, no invented account number and no simulated transaction.
 *
 * Where the backend reports nothing, the screen explains the actual state (no wallet provisioned,
 * no receiving number yet, no recent activity) instead of filling the gap with sample data.
 */
export const HomeScreen: React.FC = () => {
  const signedInCustomer = useAuthStore((state) => state.customerId ?? null);
  const navigation = useNavigation<NavigationProp>();

  const [dashboard, setDashboard] = useState<CustomerDashboard | null>(null);
  const [kyc, setKyc] = useState<CustomerKycProjection | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [kycError, setKycError] = useState('');
  // Hidden until this phone's saved choice is known, so a hidden balance never flashes on opening.
  const [balanceVisible, setBalanceVisible] = useState(false);
  const { unread, arrivalCount } = useMoneyAlerts();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  /**
   * Customer-owned activation readiness. Only fetched when the dashboard shows no wallet: that is
   * the one state where the customer can do something about it, and fetching it otherwise would
   * imply an action that does not exist for an already-provisioned account.
   */
  const [activation, setActivation] = useState<CustomerActivationView | null>(null);
  const [activationError, setActivationError] = useState('');
  const [activationBusy, setActivationBusy] = useState(false);
  const [activationNotice, setActivationNotice] = useState('');

  const load = useCallback(async () => {
    setError('');
    setKycError('');
    try {
      // One dashboard read per load: the same projection drives balance, activity and the
      // activation check. A failed refresh keeps the last known dashboard on screen (with the
      // error banner) instead of wiping the balance and reporting a false-empty activity list.
      const projection = await CustomerAccountApi.dashboard();
      setDashboard(projection);
      if (!projection.balance.primary) {
        try {
          setActivation(await CustomerActivationApi.view());
          setActivationError('');
        } catch {
          // Activation readiness is supplementary. Its failure must not blank the dashboard; the
          // card simply explains that the check could not be made.
          setActivation(null);
          setActivationError('We could not check your activation status just now.');
        }
      } else {
        setActivation(null);
        setActivationError('');
      }
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'We could not load your account just now.',
      );
    }
    try {
      setKyc(await CustomerAccountApi.kyc());
    } catch {
      // The KYC card is supplementary: its failure must not blank the banking dashboard.
      setKyc(null);
      setKycError('Verification status is temporarily unavailable.');
    }
  }, []);

  /**
   * ARENA 20 review finding — the dashboard was only fetched on mount, so returning to Home
   * after funding or a transfer kept showing the pre-activity balance and an empty activity
   * list. Reload on every focus so Home always reflects the latest backend projection; the
   * already-loaded dashboard stays visible while the refresh is in flight.
   */
  useFocusEffect(
    useCallback(() => {
      let live = true;
      setIsLoading(true);
      void load().finally(() => {
        if (live) setIsLoading(false);
      });
      return () => {
        live = false;
      };
    }, [load]),
  );

  /**
   * Provisions this customer's own wallet through `POST /customers/me/activation`.
   *
   * The idempotency key is derived from the customer id (never random per press), so a retry after
   * a timeout converges on the same wallet instead of provisioning a second one. Nothing here
   * activates the customer's lifecycle: the backend refuses unless MonieNaija already did that.
   */
  const activateWallet = useCallback(async () => {
    if (!activation || activationBusy) return;
    setActivationBusy(true);
    setActivationNotice('');
    try {
      const result = await CustomerActivationApi.activate(
        activationIdempotencyKey(activation.customerId),
      );
      setActivationNotice(
        result.replayed || result.activated
          ? `Your ${result.currency} wallet is ready. Pull down to refresh your balance.`
          : 'Activation is being processed.',
      );
      await load();
    } catch (caught) {
      const message =
        caught instanceof Error && caught.message ? caught.message : 'Activation failed.';
      setActivationNotice(message);
    } finally {
      setActivationBusy(false);
    }
  }, [activation, activationBusy, load]);

  useEffect(() => {
    let live = true;
    SecureStorage.getDurable(HIDE_BALANCE_KEY)
      .catch(() => null)
      .then((hidden) => {
        if (live) setBalanceVisible(hidden !== '1');
      });
    return () => {
      live = false;
    };
  }, []);

  const toggleBalance = useCallback(() => {
    const next = !balanceVisible;
    setBalanceVisible(next);
    SecureStorage.setDurable(HIDE_BALANCE_KEY, next ? '0' : '1').catch(() => undefined);
  }, [balanceVisible]);

  // Money arrived while Home is open: show the new balance without waiting for a pull-down.
  useEffect(() => {
    if (arrivalCount > 0) void load();
  }, [arrivalCount, load]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    void load().finally(() => setIsRefreshing(false));
  }, [load]);

  const greeting = useMemo(() => greetingFor(new Date().getHours()), []);
  const displayName =
    dashboard?.profile?.displayName?.trim() || dashboard?.profile?.legalName?.trim() || 'there';
  const primaryWallet = dashboard?.balance.primary ?? null;
  const receivingNumber = dashboard?.receivingIdentity ?? null;
  const recent = dashboard?.recentTransactions.items ?? [];

  const copyReceivingNumber = useCallback(async () => {
    if (!receivingNumber) return;
    try {
      await Clipboard.setStringAsync(receivingNumber);
      setCopyError('');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError('Copy did not work on this device. Long-press the number to copy it.');
    }
  }, [receivingNumber]);

  const tierLabel = KYC_LEVEL_LABELS[kyc?.kycLevel ?? ''] ?? 'Tier unavailable';
  const kycStatus = KYC_STATUS_LABELS[kyc?.kycStatus ?? ''] ?? kyc?.kycStatus ?? 'Unknown';
  const pathway = kycPathwayCopy(
    kyc?.upgradePathway.status,
    kyc?.upgradePathway.nextLevel,
    tierLabel,
  );

  if (isLoading && !dashboard) {
    return <LoadingState message="Loading your MonieNaija account…" />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.board.green]}
            tintColor={theme.colors.board.green}
          />
        }
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerRow}>
          <View style={styles.brand}>
            <BrandWordmark />
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={unread ? 'Notifications, new messages' : 'Notifications'}
            onPress={() => navigation.navigate('Notifications')}
            style={styles.avatarButton}
            hitSlop={8}
            testID="home-notifications"
          >
            <Feather name="bell" size={20} color={theme.colors.board.green} />
            {unread ? <View style={styles.unreadDot} /> : null}
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open profile and security"
            onPress={() => navigation.navigate('Profile')}
            style={styles.avatarButton}
            hitSlop={8}
          >
            <Feather name="user" size={20} color={theme.colors.board.green} />
          </TouchableOpacity>
        </View>

        <View style={styles.greetingBlock}>
          <Text style={styles.greeting}>{greeting},</Text>
          <Text style={styles.name} numberOfLines={2}>
            {displayName}
          </Text>
        </View>

        {!!error && (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Your wallet couldn’t load</Text>
            <Text style={styles.errorText}>We can’t show your balance right now.</Text>
            <Text style={styles.errorText}>Check before you transact</Text>
            <Text style={styles.errorText}>Refresh your wallet before starting a payment.</Text>
            <View style={styles.errorActions}>
              <TouchableOpacity
                onPress={onRefresh}
                accessibilityRole="button"
                hitSlop={8}
                style={styles.linkButton}
              >
                <Text style={styles.retryLink}>Refresh wallet</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => navigation.navigate('Support')}
                accessibilityRole="button"
                hitSlop={8}
                style={styles.linkButton}
              >
                <Text style={styles.retryLink}>Get help</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* N14 (v8 p41): a failed dashboard read leaves the wallet state UNKNOWN — the error
            banner above is the whole state. The no-wallet card belongs only to a successful
            read that found no wallet. */}
        {primaryWallet ? (
          <>
            <View style={styles.balanceCard}>
              <View pointerEvents="none" style={styles.blobPeach} />
              <View pointerEvents="none" style={styles.blobCream} />
              <View style={styles.balanceHeader}>
                <Text style={styles.balanceLabel}>Available balance</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={balanceVisible ? 'Hide balance' : 'Show balance'}
                  onPress={toggleBalance}
                  hitSlop={10}
                  style={styles.eyeButton}
                >
                  <Feather
                    name={balanceVisible ? 'eye' : 'eye-off'}
                    size={14}
                    color={theme.colors.board.ink}
                  />
                  <Text style={styles.eyeText}>{balanceVisible ? 'Hide' : 'Show'}</Text>
                </TouchableOpacity>
              </View>
              <Text
                style={styles.balanceValue}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.55}
                accessibilityLabel={
                  balanceVisible
                    ? `Available balance ${formatMinor(primaryWallet.balanceMinor)}`
                    : 'Available balance hidden'
                }
              >
                {balanceVisible ? formatMinor(primaryWallet.balanceMinor) : HIDDEN_BALANCE}
              </Text>
            </View>

            <FingerprintCard customerId={signedInCustomer} offer />

            <View style={styles.receivingCard}>
              <View style={styles.receivingRow}>
                <View style={styles.receivingCopy}>
                  <Text style={styles.receivingLabel}>Your receiving number</Text>
                  <Text style={styles.receivingValue} selectable>
                    {receivingNumber ?? 'Not issued yet'}
                  </Text>
                </View>
                {receivingNumber ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Show my QR code"
                    onPress={() => navigation.navigate('ReceiveMoney')}
                    style={[styles.copyButton, styles.qrButton]}
                    testID="home-qr"
                  >
                    <Feather name="grid" size={16} color={theme.colors.board.greenDeep} />
                    <Text style={styles.copyText}>QR</Text>
                  </TouchableOpacity>
                ) : null}
                {receivingNumber ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Copy receiving number"
                    onPress={copyReceivingNumber}
                    style={styles.copyButton}
                  >
                    <Feather
                      name={copied ? 'check' : 'copy'}
                      size={16}
                      color={copied ? theme.colors.board.green : theme.colors.board.greenDeep}
                    />
                    <Text style={styles.copyText}>{copied ? 'Copied' : 'Copy'}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {!!copyError && (
                <Text style={styles.copyError} accessibilityRole="alert">
                  {copyError}
                </Text>
              )}
              {copied && !copyError ? (
                <Text style={styles.copyDone} accessibilityLiveRegion="polite">
                  Receiving number copied.
                </Text>
              ) : null}
              {!receivingNumber ? (
                <Text style={styles.receivingHint}>
                  Your phone-based receiving number has not been issued for this account yet. You
                  can receive money once it is ready.
                </Text>
              ) : null}
            </View>
          </>
        ) : error ? null : (
          <View style={styles.noWalletCard}>
            <Text style={styles.noWalletTitle}>Your wallet is not ready yet</Text>
            <Text style={styles.noWalletBody}>
              {dashboard
                ? 'Your wallet is not ready yet. Balances and transfers will be available once it is set up.'
                : 'We could not confirm your wallet. Pull down to retry.'}
            </Text>
            {activation ? (
              <View style={styles.activationBlock}>
                <Text style={styles.activationLabel}>
                  {activation.activatable
                    ? 'Every requirement is met. You can set up your wallet now.'
                    : 'Your account is not ready for a wallet yet:'}
                </Text>
                {!activation.activatable ? (
                  <View style={styles.activationList}>
                    {activation.requirements
                      .filter((requirement) => requirement.state !== 'MET')
                      .map((requirement) => (
                        <Text key={requirement.code} style={styles.activationRequirement}>
                          ○ {requirement.label}
                          {requirement.state === 'UNAVAILABLE' ? ' (could not be confirmed)' : ''}
                        </Text>
                      ))}
                  </View>
                ) : (
                  <Button
                    label={activationBusy ? 'Setting up…' : 'Set up my wallet'}
                    loading={activationBusy}
                    onPress={() => void activateWallet()}
                  />
                )}
              </View>
            ) : null}
            {!!activationError && <Text style={styles.activationError}>{activationError}</Text>}
            {!!activationNotice && <Text style={styles.activationNotice}>{activationNotice}</Text>}
            <Button
              label="Contact support"
              variant="outline"
              onPress={() => navigation.navigate('Support')}
            />
          </View>
        )}

        {/* ARENA 20 (O06): two separate transfer routes — never one shared mode toggle. */}
        <View style={styles.actionsRow}>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.actionTile, styles.tileMint]}
            onPress={() => navigation.navigate('SendMoney')}
          >
            <Feather name="send" size={22} color={theme.colors.board.green} />
            <Text style={styles.actionLabel}>To MonieNaija</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.actionTile, styles.tileCream]}
            onPress={() => navigation.navigate('BankTransfer')}
          >
            <Feather name="grid" size={22} color={theme.colors.board.green} />
            <Text style={styles.actionLabel}>To Banks</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.actionTile, styles.tileWarm]}
            onPress={() => navigation.navigate('AddMoney')}
          >
            <Feather name="download" size={22} color={theme.colors.board.green} />
            <Text style={styles.actionLabel}>Add money</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.tileRow}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open transaction history"
            style={[styles.quickTile, styles.tileCream]}
            onPress={() => navigation.navigate('Transactions')}
          >
            <View style={[styles.quickIcon, styles.quickIconCream]}>
              <Feather name="clock" size={18} color={theme.colors.board.orange} />
            </View>
            <Text style={styles.quickLabel}>History</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open saved recipients"
            style={[styles.quickTile, styles.tileMint]}
            onPress={() => navigation.navigate('SavedBeneficiaries')}
          >
            <View style={[styles.quickIcon, styles.quickIconMint]}>
              <Feather name="user" size={18} color={theme.colors.board.green} />
            </View>
            <Text style={styles.quickLabel}>Recipients</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open cards"
            style={[styles.quickTile, styles.tileCream]}
            onPress={() => navigation.navigate('Cards')}
          >
            <View style={[styles.quickIcon, styles.quickIconCream]}>
              <Feather name="credit-card" size={18} color={theme.colors.board.orange} />
            </View>
            <Text style={styles.quickLabel}>Cards</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            style={[styles.quickTile, styles.tileWarm]}
            onPress={() => navigation.navigate('Profile')}
          >
            <View style={[styles.quickIcon, styles.quickIconWarm]}>
              <Feather name="settings" size={18} color={theme.colors.neutral.slate} />
            </View>
            <Text style={styles.quickLabel}>Settings</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent activity</Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => navigation.navigate('Transactions')}
            hitSlop={8}
            style={styles.linkButton}
          >
            <Text style={styles.sectionLink}>View all</Text>
          </TouchableOpacity>
        </View>

        {recent.length === 0 ? (
          <View style={styles.emptyState}>
            {error && !dashboard ? (
              <>
                <Text style={styles.emptyTitle}>Recent activity unavailable</Text>
                <Text style={styles.emptyBody}>
                  We could not load your activity, so we cannot say whether you have any
                  transactions yet. Refresh your wallet to try again.
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.emptyTitle}>No transactions yet</Text>
                <Text style={styles.emptyBody}>Your transactions will appear here.</Text>
              </>
            )}
          </View>
        ) : (
          <View style={styles.activityCard}>
            {recent.map((item) => {
              const row = mapTransactionToRow(item);
              return (
                <View key={item.id}>
                  <TransactionRow
                    amountMinor={row.amountMinor}
                    createdAt={row.createdAt}
                    currency={row.currency}
                    id={row.id}
                    narration={row.narration}
                    showStatus={false}
                    compact
                    onPress={() =>
                      navigation.navigate('TransactionDetail', {
                        transactionId: item.id,
                        preview: {
                          type: item.type,
                          narration: row.narration,
                          reference: row.reference,
                          amountMinor: row.amountMinor,
                          currency: row.currency,
                          status: item.status,
                          createdAt: row.createdAt,
                        },
                      })
                    }
                    nothingDebited={row.nothingDebited}
                    reference={row.reference}
                    sign={row.sign}
                    status={row.status}
                  />
                </View>
              );
            })}
          </View>
        )}

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open verification and limits"
          style={styles.kycCard}
          onPress={() => navigation.navigate('KycStatus')}
        >
          <View style={styles.kycHeader}>
            <View>
              <Text style={styles.kycEyebrow}>Verification</Text>
              <Text style={styles.kycTier}>{tierLabel}</Text>
            </View>
            {kyc ? (
              <StatusBadge
                status={
                  kyc.kycStatus === 'APPROVED'
                    ? 'ACTIVE'
                    : kyc.kycStatus === 'REJECTED'
                      ? 'FAILED'
                      : 'PENDING'
                }
              />
            ) : null}
          </View>
          {kycError ? (
            <Text style={styles.kycBody}>{kycError}</Text>
          ) : (
            <>
              <Text style={styles.kycStatusLine}>{kycStatus}</Text>
              <Text style={styles.kycBody}>{pathway.title}</Text>
            </>
          )}
          <Text style={styles.kycLink}>{pathway.actionLabel ?? 'View verification details'} →</Text>
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => navigation.navigate('Support')}
          style={styles.supportLink}
        >
          <Feather name="headphones" size={18} color={theme.colors.board.green} />
          <Text style={styles.supportLinkText}>Help and support</Text>
        </TouchableOpacity>
      </ScrollView>
      <TabBar active="Home" />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface.cream,
    padding: theme.spacing.xl,
  },
  loadingText: {
    marginTop: theme.spacing.md,
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.lg,
  },
  brand: { flex: 1, alignItems: 'flex-start' },
  identity: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.primary.main,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.spacing.md,
  },
  avatarText: {
    color: theme.colors.surface.goldSoft,
    fontWeight: theme.typography.weights.bold,
    fontSize: theme.typography.sizes.base,
  },
  greetingBlock: { marginBottom: theme.spacing.md },
  greeting: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  name: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.dark,
  },
  unreadDot: {
    position: 'absolute',
    top: 8,
    right: 9,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: theme.colors.neutral.white,
    backgroundColor: theme.colors.feedback.error,
  },
  avatarButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.board.mintSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 10,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  errorTitle: {
    color: theme.colors.feedback.error,
    fontWeight: theme.typography.weights.bold,
    fontSize: theme.typography.sizes.sm,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.lg,
    marginTop: theme.spacing.xs,
  },
  linkButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  retryLink: {
    color: theme.colors.feedback.error,
    fontWeight: theme.typography.weights.bold,
    fontSize: theme.typography.sizes.xs,
  },
  balanceCard: {
    backgroundColor: theme.colors.board.mint,
    borderRadius: 20,
    padding: theme.spacing.xl,
    marginBottom: theme.spacing.md,
    overflow: 'hidden',
  },
  blobPeach: {
    position: 'absolute',
    right: -30,
    bottom: -46,
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: theme.colors.board.peach,
    opacity: 0.9,
  },
  blobCream: {
    position: 'absolute',
    right: 54,
    bottom: -58,
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: theme.colors.board.cream,
    opacity: 0.85,
  },
  balanceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  balanceLabel: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  eyeButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.neutral.white,
    borderRadius: 999,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs + 1,
  },
  eyeText: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
  },
  balanceValue: {
    color: theme.colors.board.ink,
    fontSize: 34,
    fontWeight: theme.typography.weights.bold,
    marginTop: theme.spacing.sm,
  },
  receivingCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.lg,
  },
  receivingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  receivingCopy: { flex: 1, flexShrink: 1 },
  receivingLabel: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.xs,
  },
  receivingValue: {
    flexShrink: 1,
    color: theme.colors.neutral.black,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    marginTop: 2,
    letterSpacing: 0.5,
  },
  receivingHint: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.sm,
    lineHeight: 18,
  },
  qrButton: { marginLeft: 0 },
  copyButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.board.mintChip,
    borderRadius: 999,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs + 1,
    marginLeft: theme.spacing.md,
  },
  copyText: {
    color: theme.colors.board.greenDeep,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
  },
  copyError: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.sm,
    lineHeight: 18,
  },
  copyDone: {
    color: theme.colors.board.greenDeep,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.sm,
  },
  activationBlock: { gap: 8, marginTop: 4 },
  activationLabel: { fontSize: 13, lineHeight: 19, color: '#334155' },
  activationList: { gap: 4 },
  activationRequirement: { fontSize: 13, lineHeight: 19, color: '#475569' },
  activationError: { fontSize: 13, lineHeight: 19, color: '#b91c1c' },
  activationNotice: { fontSize: 13, lineHeight: 19, color: '#166534' },
  noWalletCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.surface.hairline,
    padding: theme.spacing.xl,
    marginBottom: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  noWalletTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.dark,
  },
  noWalletBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
    marginBottom: theme.spacing.sm,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  actionTile: {
    flex: 1,
    minHeight: 80,
    borderRadius: 16,
    paddingHorizontal: 4,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  actionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.board.ink,
    textAlign: 'center',
  },
  tileRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.lg,
  },
  quickTile: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: theme.spacing.md,
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  tileCream: { backgroundColor: theme.colors.board.creamTile },
  tileMint: { backgroundColor: theme.colors.board.tileMint },
  tileWarm: { backgroundColor: theme.colors.board.tileWarm },
  quickIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickIconCream: { backgroundColor: theme.colors.neutral.white },
  quickIconMint: { backgroundColor: theme.colors.neutral.white },
  quickIconWarm: { backgroundColor: theme.colors.neutral.white },
  quickLabel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.medium,
    textAlign: 'center',
  },
  kycCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.surface.hairline,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.xl,
    gap: theme.spacing.xs,
  },
  kycHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kycEyebrow: {
    fontSize: 10,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: theme.colors.surface.goldInk,
  },
  kycTier: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.dark,
    marginTop: 2,
  },
  kycStatusLine: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginTop: theme.spacing.xs,
  },
  kycBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
    marginTop: theme.spacing.xs,
  },
  kycLink: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.green,
    marginTop: theme.spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing.sm,
  },
  sectionTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  sectionLink: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.green,
  },
  emptyState: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.surface.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  emptyTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.neutral.charcoal,
  },
  emptyBody: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    lineHeight: 18,
  },
  activityCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    overflow: 'hidden',
  },
  supportLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: theme.spacing.sm,
    minHeight: 44,
    paddingHorizontal: theme.spacing.xs,
  },
  supportLinkText: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.board.greenDeep,
    fontWeight: theme.typography.weights.medium,
  },
});
