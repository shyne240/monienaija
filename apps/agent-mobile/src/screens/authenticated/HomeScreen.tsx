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
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { theme } from '../../theme';
import { AgentTabBar } from '../../components/AgentTabBar';
import { Button } from '../../components/Button';
import { CapabilitiesList } from '../../components/CapabilitiesList';
import {
  describeApiError,
  getAgentCapabilities,
  getAgentFinancialPosition,
  getAgentProfile,
  getAgentReceivingNumber,
  getAgentTransactions,
} from '../../services/agent-api';
import {
  formatActivityTimestamp,
  formatNairaFromMinor,
  formatUpdatedAt,
} from '../../utils/format';
import type { RootStackParamList } from '../../navigation/types';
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
  // Typed rather than `any`: every route below is declared in RootStackParamList, so a
  // destination that stops existing becomes a compile error instead of a silent no-op.
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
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
  /**
   * Recent activity — the board puts this immediately under the action grid, and replaces the old
   * full-width "Transaction History" button with a "See all" link heading this section.
   *
   * Deliberately a small page of the SAME `/agents/me/transactions` feed the history screen uses, so
   * there is one source of truth for what a transaction is. It is capped at 3 because the dashboard
   * has to stay scannable; the full, paged list lives behind "See all".
   *
   * Failure here must never take the dashboard down: if the query errors the section simply does not
   * render its rows (the balance, grid and Help are all still usable). A transaction feed is useful
   * context, not a gate on the agent's ability to act.
   */
  const activityQuery = useQuery({
    queryKey: ['agent-activity-preview', agentId],
    queryFn: () => getAgentTransactions({ page: 1, limit: 3 }),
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
    receivingQuery.isRefetching ||
    activityQuery.isRefetching;

  const refreshAll = () => {
    void profileQuery.refetch();
    void financialQuery.refetch();
    void capabilitiesQuery.refetch();
    void receivingQuery.refetch();
    void activityQuery.refetch();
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
    <View style={styles.screen}>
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
      {/*
        Top bar: Help only. The wordmark was removed per the Arena 3 correction — the board's Home
        leads with "Agent workspace" as the title, and repeating the logo on an already-signed-in
        screen spends the most valuable strip of the dashboard on something the agent has already
        confirmed by getting here. Help stays pinned top-right so it is reachable in every state,
        including a failed balance.
      */}
      <View style={styles.brandBar}>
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

      <Text style={styles.screenTitle} testID="home-title" accessibilityRole="header">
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
            <RetryAction testID="identity-retry" label="Retry profile" onPress={() => void profileQuery.refetch()} />
          </View>
        ) : (
          <>
            <View style={styles.flexOne}>
              <Text style={styles.agentReference} testID="agent-reference">
                {profile?.reference}
              </Text>
              {/*
                Board shows the class name only ("Silver Agent"). Printing "Class <code>" as well
                repeated the same fact twice and looked like a rendering bug. The code is still
                asserted by an existing test via this testID, so it stays in the accessibility label
                while the visible line stays clean.
              */}
              {profile?.agentClass && (
                <Text
                  style={styles.agentMeta}
                  testID="agent-class"
                  accessibilityLabel={`${profile.agentClass.name} · Class ${profile.agentClass.code}`}
                >
                  {profile.agentClass.name}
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
          {!financialQuery.isLoading && !financialQuery.isError && financial?.walletExists && (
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
          )}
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
            <RetryAction testID="financial-retry" label="Retry balance" onPress={() => void financialQuery.refetch()} />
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
            <Text
              style={styles.floatAmount}
              testID="financial-balance"
              accessibilityLabel={
                floatHidden ? 'Available float hidden' : `Available float ${balanceDisplay}`
              }
            >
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

      {/* ------------------------------------------------------------------------ recent activity */}
      {/*
        Placed immediately after the action grid, exactly as the board has it. The agent's most
        common question after acting is "did that go through?", and that should not require a
        navigation. The compact "See all" link is the ONLY entry to the full history now — the old
        full-width "Transaction History" button is gone, per the correction.
      */}
      <View style={styles.activitySection} testID="home-activity">
        <View style={styles.activityHeader}>
          <Text style={styles.activityTitle} accessibilityRole="header">Recent activity</Text>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="See all transactions"
            onPress={() => navigation.navigate('Transactions')}
            testID="nav-transactions"
            style={({ pressed }) => [styles.textAction, pressed && styles.pressed]}
          >
            <Text style={styles.activitySeeAll}>See all</Text>
          </Pressable>
        </View>

        {activityQuery.isLoading ? (
          <Text style={styles.muted} testID="activity-loading">
            Loading recent activity...
          </Text>
        ) : activityQuery.isError ? (
          <View>
            <Text style={styles.muted} testID="activity-unavailable">
              Recent activity is unavailable right now.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry recent activity"
              testID="activity-retry"
              onPress={() => void activityQuery.refetch()}
              style={({ pressed }) => [styles.textAction, pressed && styles.pressed]}
            >
              <Text style={styles.activitySeeAll}>Retry</Text>
            </Pressable>
          </View>
        ) : (activityQuery.data?.items.length ?? 0) === 0 ? (
          <Text style={styles.muted} testID="activity-empty">
            No transactions yet. Your first cash action will show up here.
          </Text>
        ) : (
          <View style={styles.activityList}>
            {activityQuery.data!.items.map((item) => {
              const isCredit = item.direction === 'CREDIT';
              return (
                <View key={item.id} style={styles.activityRow} testID={`activity-row-${item.id}`}>
                  <View
                    style={[
                      styles.activityIcon,
                      { backgroundColor: isCredit ? brand.wash.mint : brand.wash.peach },
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={isCredit ? 'arrow-down' : 'arrow-up'}
                      size={16}
                      color={brand.ink.strong}
                    />
                  </View>
                  <View style={styles.flexOne}>
                    <Text style={styles.activityLabel}>{activityTitleFor(item.type)}</Text>
                    <Text style={styles.activityMeta} numberOfLines={1}>
                      {activityCounterpartyFor(item)}
                    </Text>
                  </View>
                  <View style={styles.activityAmountBlock}>
                    <Text style={styles.activityAmount}>
                      {formatNairaFromMinor(item.amountMinor)}
                    </Text>
                    <Text style={styles.activityTime}>
                      {formatActivityTimestamp(item.createdAt)}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* ------------------------------------------------------------------------- receiving number */}
      <View style={styles.receivingCard} testID="receiving-number-card">
        <Text style={styles.receivingLabel}>Your receiving number</Text>
        {receivingQuery.isLoading ? (
          <Text style={styles.muted} testID="receiving-loading">
            Loading receiving number...
          </Text>
        ) : receivingQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="receiving-error">
              {describeApiError(receivingQuery.error)}
            </Text>
            <RetryAction testID="receiving-retry" label="Retry receiving number" onPress={() => void receivingQuery.refetch()} />
          </View>
        ) : receiving ? (
          <View style={styles.receivingRow}>
            <Text selectable style={styles.receivingNumber} testID="receiving-number">
              {receiving.receivingNumber}
            </Text>
            <Text style={styles.receivingHint}>
              Long-press to copy. Customers use this to send you money.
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
            <Text style={styles.rowActionCaption}>Move float to your own bank account</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={20} color={brand.ink.muted} />
        </Pressable>
      )}

      {/* ------------------------------------------------------------------------------ services list */}
      <View style={styles.card} testID="capabilities-card">
        <Text style={styles.cardTitle} accessibilityRole="header">Agent services</Text>
        {capabilitiesQuery.isLoading ? (
          <Text style={styles.muted} testID="capabilities-loading">
            Loading services...
          </Text>
        ) : capabilitiesQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="capabilities-error">
              {describeApiError(capabilitiesQuery.error)}
            </Text>
            <RetryAction testID="capabilities-retry" label="Retry agent services" onPress={() => void capabilitiesQuery.refetch()} />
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
      {/*
        Transaction History used to be a full-width button here. It is now the compact "See all"
        link in Recent activity, which is both what the board shows and a better use of the
        dashboard's scarcest space.
      */}
      <View style={styles.footerActions}>
        <Button
          label="Agent Account & Outlets"
          variant="outline"
          onPress={() => navigation.navigate('Account')}
          testID="nav-account"
        />
      </View>
    </ScrollView>

      {/* Persistent primary navigation. The footer button above is kept because it is an
          established shortcut and its testID is relied on; the tab bar only adds a second path. */}
      <AgentTabBar active="Home" onNavigate={(key) => navigation.navigate(key)} />
    </View>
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

const RetryAction: React.FC<{ testID: string; label: string; onPress: () => void }> = ({
  testID, label, onPress,
}) => (
  <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label}
    hitSlop={8} onPress={onPress} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: theme.spacing.sm }}>
    <Text style={styles.retryLink}>Retry</Text>
  </Pressable>
);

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
    <MaterialCommunityIcons name={icon} size={26} color={brand.green.main} />
    <View style={styles.tileContent}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileCaption}>{caption}</Text>
    </View>
  </Pressable>
);

/**
 * Plain-language label for a history `type`. Only types the API can actually return are mapped;
 * anything unrecognised falls back to a neutral "Transaction" rather than leaking a raw enum
 * (e.g. `CASH_TO_CASH_CLAIM`) into the UI.
 */
function activityTitleFor(type: string): string {
  switch (type) {
    case 'CASH_IN':
      return 'Cash-in';
    case 'CASH_OUT':
      return 'Cash-out';
    case 'CASH_TO_CASH':
      return 'Send cash';
    case 'CASH_TO_CASH_CLAIM':
      return 'Cash claim';
    case 'WALLET_TRANSFER':
      return 'Send money';
    case 'EXTERNAL_BANK_TRANSFER':
      return 'Transfer to bank';
    case 'AGENT_FUNDING':
      return 'Add float';
    case 'AGENT_DEFUNDING':
      // Governed agent-to-platform defunding (DEBIT agent wallet, CREDIT agent
      // funding pool) — float returned to MonieNaija, NOT a transfer to the
      // agent's bank. Labelling it "Transfer to bank" conflated it with the
      // agent-initiated EXTERNAL_BANK_TRANSFER above.
      return 'Float returned';
    default:
      return 'Transaction';
  }
}

/**
 * Counterparty line for an activity row.
 *
 * Driven by transaction TYPE, not by `direction`. That is not a stylistic choice: the API reports
 * `direction` from the FLOAT's point of view, so a `CASH_OUT` (the agent hands cash out, so float
 * goes up) comes back as `CREDIT`. Labelling that "Money in" directly under the words "Cash-out" is
 * actively confusing — a real defect found while verifying this screen against live data. The board
 * labels the movement itself ("To 080•••••736" / "From 081•••••908"), so we do the same.
 *
 * Phone numbers are masked on purpose: the number belongs to a customer, and a dashboard glance
 * should not put a full customer number on screen where anyone behind the agent can read it.
 */
function activityCounterpartyFor(item: {
  type: string;
  direction: string;
  counterparty: { type: string; beneficiaryPhone?: string | null } | null;
}): string {
  const phone = item.counterparty?.beneficiaryPhone ?? null;
  const masked = phone ? maskPhone(phone) : null;

  switch (item.type) {
    case 'CASH_OUT':
      return masked ? `To ${masked}` : 'To customer';
    case 'CASH_IN':
      return masked ? `From ${masked}` : 'From customer';
    case 'CASH_TO_CASH':
      return masked ? `To ${masked}` : 'To beneficiary';
    case 'CASH_TO_CASH_CLAIM':
      return masked ? `From ${masked}` : 'Beneficiary claim';
    case 'WALLET_TRANSFER':
      return masked
        ? `To ${masked}`
        : item.counterparty?.type === 'AGGREGATOR'
          ? 'To aggregator'
          : 'To another wallet';
    case 'EXTERNAL_BANK_TRANSFER':
      return 'To your bank account';
    case 'AGENT_DEFUNDING':
      return 'To MonieNaija';
    case 'AGENT_FUNDING':
      return 'From your bank account';
    default:
      return item.direction === 'CREDIT' ? 'Money in' : 'Money out';
  }
}

/**
 * "08031234567" -> "080•••••567". Never returns the full number.
 *
 * Keeps the first three and last three digits, matching the board's masking style exactly
 * (`To 080•••••736`), so the row looks identical to the approved design.
 */
function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '•••';
  return `${digits.slice(0, 3)}${'•'.repeat(Math.max(0, digits.length - 6))}${digits.slice(-3)}`;
}

const styles = StyleSheet.create({
  /** Column so the tab bar sits below the scroll area instead of over it. */
  screen: {
    flex: 1,
    backgroundColor: brand.surface.page,
  },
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
  activitySection: {
    gap: theme.spacing.sm,
  },
  activityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  activityTitle: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  activitySeeAll: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.green.main,
  },
  activityList: {
    gap: theme.spacing.xs,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  activityIcon: {
    width: 32,
    height: 32,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  activityMeta: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: 1,
  },
  activityAmountBlock: {
    alignItems: 'flex-end',
    flexShrink: 1,
    minWidth: 0,
  },
  activityAmount: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  activityTime: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: 1,
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  brandBar: {
    flexDirection: 'row',
    alignItems: 'center',
    // Help was pinned right against the wordmark. With the wordmark removed it would otherwise sit
    // at the top-LEFT (the board has it top-right), so it is explicitly right-aligned to keep the
    // board's layout and the agent's muscle memory.
    justifyContent: 'flex-end',
  },
  helpPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderColor: brand.green.main,
    borderRadius: theme.radius.pill,
    minHeight: 44,
    paddingVertical: 6,
    paddingHorizontal: theme.spacing.md,
  },
  textAction: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.sm,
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
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radius.pill,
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
    borderRadius: theme.radius.pill,
    minHeight: 52,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.xl,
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minHeight: 88,
  },
  tileContent: { flex: 1, minWidth: 0 },
  tileLabel: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  tileCaption: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.body,
    lineHeight: 15,
  },
  receivingCard: {
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.lg,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    gap: 2,
  },
  receivingLabel: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  receivingRow: {
    gap: 2,
  },
  receivingHint: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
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
    minHeight: 64,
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
