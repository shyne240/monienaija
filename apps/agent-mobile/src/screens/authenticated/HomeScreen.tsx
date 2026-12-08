import React, { useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { theme } from '../../theme';
import { BrandWordmark } from '../../components/BrandWordmark';
import { Button } from '../../components/Button';
import { CapabilitiesList } from '../../components/CapabilitiesList';
import {
  describeApiError,
  getAgentCapabilities,
  getAgentFinancialPosition,
  getAgentProfile,
  getAgentReceivingNumber,
} from '../../services/agent-api';
import { formatNairaFromMinor, formatUpdatedAt } from '../../utils/format';
import { useAuthStore } from '../../store/auth-store';

const { brand } = theme;

type ServiceKey =
  | 'CASH_IN'
  | 'CASH_OUT'
  | 'CASH_TO_CASH'
  | 'WALLET_TRANSFER'
  | 'EXTERNAL_BANK_TRANSFER'
  | 'AGENT_FUNDING';

/**
 * Agent Home (V1-AGENT-MOBILE-02), redesigned to the approved board 01 "Agent home".
 *
 * Behaviour is unchanged from #102 — every service entry remains **fail-closed**, rendered only
 * while the backend's `/agents/me/capabilities` evaluation says `allowed === true`. The redesign
 * changes presentation only: the four primary journeys are promoted to a 2×2 tile grid, the float
 * gets a prominent panel with `Add float` inside it, and `Transfer to bank` is kept in its own
 * section below — deliberately not adjacent to `Add float`, because they move money in opposite
 * directions (top-up vs withdrawal) and confusing them is a real-money error.
 *
 * Money remains server-authoritative: the client formats minor units and never computes balances.
 */
export const HomeScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { agentId } = useAuthStore();
  const [floatHidden, setFloatHidden] = useState(false);

  const profileQuery = useQuery({
    queryKey: ['agent-profile', agentId],
    queryFn: getAgentProfile,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const financialQuery = useQuery({
    queryKey: ['agent-financial-position', agentId],
    queryFn: getAgentFinancialPosition,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const capabilitiesQuery = useQuery({
    queryKey: ['agent-capabilities', agentId],
    queryFn: getAgentCapabilities,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const receivingQuery = useQuery({
    queryKey: ['agent-receiving-number', agentId],
    queryFn: getAgentReceivingNumber,
    enabled: !!agentId,
    staleTime: 30_000,
  });

  const profile = profileQuery.data;
  const financial = financialQuery.data;
  const receiving = receivingQuery.data;

  const isRefreshing =
    profileQuery.isRefetching ||
    financialQuery.isRefetching ||
    capabilitiesQuery.isRefetching ||
    receivingQuery.isRefetching;

  const refreshAll = () => {
    void profileQuery.refetch();
    void financialQuery.refetch();
    void capabilitiesQuery.refetch();
    void receivingQuery.refetch();
  };

  /**
   * Single fail-closed capability check. Returns false while capabilities are loading or errored,
   * so a service is never shown before the backend has allowed it.
   */
  const allows = (service: ServiceKey): boolean =>
    capabilitiesQuery.data?.evaluations.find((e) => e.canonicalService === service)?.allowed ===
    true;

  const balanceDisplay = floatHidden
    ? '••••••'
    : financial
      ? formatNairaFromMinor(financial.balanceMinor)
      : '—';

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={refreshAll}
          tintColor={brand.green.main}
        />
      }
      testID="home-screen"
    >
      {/* Brand bar: wordmark left, Help right — Help is reachable from every state of this screen. */}
      <View style={styles.brandBar}>
        <BrandWordmark width={132} testID="home-wordmark" />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Help and support"
          onPress={() => navigation.navigate('Support')}
          testID="nav-support-home"
          style={({ pressed }) => [styles.helpPill, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons
            name="help-circle-outline"
            size={16}
            color={brand.green.main}
          />
          <Text style={styles.helpPillText}>Help</Text>
        </Pressable>
      </View>

      <Text style={styles.screenTitle} testID="home-title">
        Agent workspace
      </Text>

      {/* ---------------------------------------------------------------- identity + availability */}
      <View style={styles.identityRow} testID="agent-identity-card">
        {profileQuery.isLoading ? (
          <Text style={styles.muted} testID="identity-loading">
            Loading Agent profile...
          </Text>
        ) : profileQuery.isError ? (
          <View style={styles.flexOne}>
            <Text style={styles.errorText} testID="identity-error">
              {describeApiError(profileQuery.error)}
            </Text>
            <Text style={styles.retryLink} testID="identity-retry" onPress={() => profileQuery.refetch()}>
              Retry
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.flexOne}>
              <Text style={styles.agentReference} testID="agent-reference">
                {profile?.reference}
              </Text>
              {profile?.agentClass && (
                <Text style={styles.agentMeta} testID="agent-class">
                  {profile.agentClass.name} · Class {profile.agentClass.code}
                </Text>
              )}
            </View>
            <View
              style={[
                styles.statusBadge,
                profile?.status === 'ACTIVE' ? styles.statusActive : styles.statusInactive,
              ]}
            >
              <Text
                style={[
                  styles.statusText,
                  profile?.status !== 'ACTIVE' && styles.statusTextInactive,
                ]}
                testID="agent-status"
              >
                {profile?.status ?? '—'}
              </Text>
            </View>
          </>
        )}
      </View>

      {/* ------------------------------------------------------------------------ available float */}
      <View style={styles.floatPanel} testID="financial-position-card">
        <View style={styles.floatHeaderRow}>
          <Text style={styles.floatLabel}>Available float</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={floatHidden ? 'Show float balance' : 'Hide float balance'}
            onPress={() => setFloatHidden((v) => !v)}
            testID="float-visibility-toggle"
            style={styles.floatToggle}
          >
            <MaterialCommunityIcons
              name={floatHidden ? 'eye-outline' : 'eye-off-outline'}
              size={16}
              color={brand.ink.body}
            />
            <Text style={styles.floatToggleText}>{floatHidden ? 'Show' : 'Hide'}</Text>
          </Pressable>
        </View>

        {financialQuery.isLoading ? (
          <Text style={styles.muted} testID="financial-loading">
            Loading balance...
          </Text>
        ) : financialQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="financial-error">
              {describeApiError(financialQuery.error)}
            </Text>
            <Text
              style={styles.retryLink}
              testID="financial-retry"
              onPress={() => financialQuery.refetch()}
            >
              Retry
            </Text>
          </View>
        ) : financial && !financial.walletExists ? (
          <View testID="financial-no-wallet">
            <Text style={styles.floatAmount}>No wallet yet</Text>
            <Text style={styles.muted}>
              Your electronic float wallet has not been provisioned.
            </Text>
          </View>
        ) : financial ? (
          <>
            <Text style={styles.floatAmount} testID="financial-balance">
              {balanceDisplay}
            </Text>
            <Text style={styles.floatMeta} testID="financial-meta">
              {financial.currency}
              {financial.status ? ` — wallet ${financial.status}` : ''}
              {'  ·  '}
              Updated {formatUpdatedAt(financialQuery.dataUpdatedAt)}
            </Text>
          </>
        ) : null}

        {/*
          Add float lives INSIDE the float panel and is intentionally the only action here.
          Topping up the float and transferring float out to a bank are opposite money movements,
          so "Transfer to bank" is rendered in its own section far below rather than beside this.
        */}
        {/*
          Gated on AGENT_FUNDING, fail-closed like every other action: a pending or failed
          capabilities query yields no Add float. Offering a top-up that the backend will refuse
          sends the agent down a flow that can only end in an error.
        */}
        {allows('AGENT_FUNDING') && (
          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.navigate('FundingAccount')}
            testID="nav-add-float"
            style={({ pressed }) => [styles.addFloatButton, pressed && styles.pressed]}
          >
            <MaterialCommunityIcons name="plus" size={18} color={theme.colors.neutral.white} />
            <Text style={styles.addFloatText}>Add float</Text>
          </Pressable>
        )}
      </View>

      {/* -------------------------------------------------------------------- primary journey tiles */}
      <View style={styles.tileGrid} testID="home-tiles">
        {allows('CASH_IN') && (
          <JourneyTile
            testID="nav-cash-to-wallet"
            label="Cash-in"
            caption="Receive cash from customer"
            icon="arrow-down-circle-outline"
            background={brand.wash.mint}
            onPress={() => navigation.navigate('CashToWallet')}
          />
        )}
        {allows('CASH_OUT') && (
          <JourneyTile
            testID="nav-wallet-to-cash"
            label="Cash-out"
            caption="Give cash to customer"
            icon="arrow-up-circle-outline"
            background={brand.wash.peach}
            onPress={() => navigation.navigate('WalletToCash')}
          />
        )}
        {allows('CASH_TO_CASH') && (
          <JourneyTile
            testID="nav-cash-to-cash"
            label="Send cash"
            caption="Send for cash pickup"
            icon="send-outline"
            background={brand.wash.cream}
            onPress={() => navigation.navigate('CashToCash')}
          />
        )}
        {allows('CASH_TO_CASH') && (
          <JourneyTile
            testID="nav-cash-to-cash-claim"
            label="Claim cash"
            caption="Pay a beneficiary"
            icon="qrcode-scan"
            background={brand.wash.mint}
            onPress={() => navigation.navigate('CashToCashClaim')}
          />
        )}
      </View>

      {/* The claim tile's copy must keep stating both supported settlement methods (existing test). */}
      {allows('CASH_TO_CASH') && (
        <Text style={styles.helper} testID="c2c-redemption-method-note">
          Claims can credit the beneficiary&apos;s Customer wallet or the claiming Agent&apos;s NGN
          float for cash payout. Physical cash handover is separate from ledger settlement.
        </Text>
      )}

      {/* ------------------------------------------------------------------------- receiving number */}
      <View style={styles.card} testID="receiving-number-card">
        <Text style={styles.cardTitle}>Your receiving number</Text>
        {receivingQuery.isLoading ? (
          <Text style={styles.muted} testID="receiving-loading">
            Loading receiving number...
          </Text>
        ) : receivingQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="receiving-error">
              {describeApiError(receivingQuery.error)}
            </Text>
            <Text
              style={styles.retryLink}
              testID="receiving-retry"
              onPress={() => receivingQuery.refetch()}
            >
              Retry
            </Text>
          </View>
        ) : receiving ? (
          <View>
            <Text selectable style={styles.receivingNumber} testID="receiving-number">
              {receiving.receivingNumber}
            </Text>
            <Text style={styles.muted}>
              Long-press to copy. Customers use this number to send money to you.
            </Text>
          </View>
        ) : (
          <Text style={styles.muted} testID="receiving-none">
            No receiving number is assigned to this agent yet.
          </Text>
        )}
      </View>

      {/* --------------------------------------------------------------- send money + transfer to bank */}
      {allows('WALLET_TRANSFER') && (
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate('SendMoney')}
          testID="nav-send-money"
          style={({ pressed }) => [styles.rowAction, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons
            name="bank-transfer-out"
            size={20}
            color={brand.green.main}
          />
          <View style={styles.flexOne}>
            <Text style={styles.rowActionTitle}>Send money</Text>
            <Text style={styles.rowActionCaption}>Transfer float to another wallet</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={20} color={brand.ink.muted} />
        </Pressable>
      )}

      {allows('EXTERNAL_BANK_TRANSFER') && (
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate('BankWithdrawal')}
          testID="nav-bank-withdrawal"
          style={({ pressed }) => [styles.rowAction, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons name="bank-outline" size={20} color={brand.ink.body} />
          <View style={styles.flexOne}>
            <Text style={styles.rowActionTitle}>Transfer to bank</Text>
            <Text style={styles.rowActionCaption}>Withdraw float to your own bank account</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={20} color={brand.ink.muted} />
        </Pressable>
      )}

      {/* ------------------------------------------------------------------------------ services list */}
      <View style={styles.card} testID="capabilities-card">
        <Text style={styles.cardTitle}>Agent services</Text>
        {capabilitiesQuery.isLoading ? (
          <Text style={styles.muted} testID="capabilities-loading">
            Loading services...
          </Text>
        ) : capabilitiesQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="capabilities-error">
              {describeApiError(capabilitiesQuery.error)}
            </Text>
            <Text
              style={styles.retryLink}
              testID="capabilities-retry"
              onPress={() => capabilitiesQuery.refetch()}
            >
              Retry
            </Text>
          </View>
        ) : capabilitiesQuery.data ? (
          <CapabilitiesList capabilities={capabilitiesQuery.data} testID="capabilities-list" />
        ) : null}
        <Text style={styles.helper}>
          Enabled services unlock their transaction actions above. Disabled services remain
          unavailable until granted to your agent class.
        </Text>
      </View>

      {/* ----------------------------------------------------------------------------- secondary nav */}
      <View style={styles.footerActions}>
        <Button
          label="Transaction History"
          variant="outline"
          onPress={() => navigation.navigate('Transactions')}
          testID="nav-transactions"
        />
        <Button
          label="Agent Account & Outlets"
          variant="outline"
          onPress={() => navigation.navigate('Account')}
          testID="nav-account"
        />
      </View>
    </ScrollView>
  );
};

/** One primary journey tile in the 2×2 grid. */
interface JourneyTileProps {
  testID: string;
  label: string;
  caption: string;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  background: string;
  onPress: () => void;
}

const JourneyTile: React.FC<JourneyTileProps> = ({
  testID,
  label,
  caption,
  icon,
  background,
  onPress,
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={`${label}. ${caption}`}
    onPress={onPress}
    testID={testID}
    style={({ pressed }) => [styles.tile, { backgroundColor: background }, pressed && styles.pressed]}
  >
    <MaterialCommunityIcons name={icon} size={22} color={brand.ink.strong} />
    <Text style={styles.tileLabel}>{label}</Text>
    <Text style={styles.tileCaption}>{caption}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  page: {
    backgroundColor: brand.surface.page,
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  flexOne: {
    flex: 1,
  },
  brandBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  helpPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderColor: brand.green.main,
    borderRadius: theme.radius.pill,
    paddingVertical: 6,
    paddingHorizontal: theme.spacing.md,
  },
  helpPillText: {
    color: brand.green.main,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
  },
  screenTitle: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: -0.4,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  agentReference: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  agentMeta: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    marginTop: 2,
  },
  statusBadge: {
    borderRadius: theme.radius.pill,
    paddingVertical: 4,
    paddingHorizontal: theme.spacing.md,
  },
  statusActive: {
    backgroundColor: brand.green.wash,
  },
  statusInactive: {
    backgroundColor: theme.colors.feedback.warningLight,
  },
  statusText: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: brand.green.dark,
  },
  statusTextInactive: {
    color: theme.colors.secondary.dark,
  },
  floatPanel: {
    backgroundColor: brand.green.wash,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  floatHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  floatLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: brand.ink.body,
  },
  floatToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  floatToggleText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
  },
  floatAmount: {
    fontSize: theme.typography.sizes.huge,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: -1,
  },
  floatMeta: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
  },
  addFloatButton: {
    marginTop: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    backgroundColor: brand.green.main,
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.md,
  },
  addFloatText: {
    color: theme.colors.neutral.white,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  tile: {
    flexGrow: 1,
    flexBasis: '46%',
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    gap: 4,
    minHeight: 104,
  },
  tileLabel: {
    marginTop: theme.spacing.sm,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  tileCaption: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.body,
    lineHeight: 15,
  },
  card: {
    backgroundColor: brand.surface.page,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
    padding: theme.spacing.lg,
  },
  cardTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    marginBottom: theme.spacing.sm,
  },
  rowAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: brand.surface.page,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
  },
  rowActionTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  rowActionCaption: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: 2,
  },
  footerActions: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.sm,
  },
  receivingNumber: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 2,
    color: brand.ink.strong,
    fontVariant: ['tabular-nums'],
    marginBottom: theme.spacing.sm,
  },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  errorText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
    fontWeight: theme.typography.weights.medium,
    marginBottom: theme.spacing.sm,
  },
  retryLink: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.green.main,
    marginBottom: theme.spacing.sm,
  },
  helper: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 16,
  },
  pressed: {
    opacity: 0.85,
  },
});
