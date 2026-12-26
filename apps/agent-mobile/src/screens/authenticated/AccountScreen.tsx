import React, { useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../theme';
import { AgentTabBar } from '../../components/AgentTabBar';
import { AccountSectionNav } from '../../components/AccountSectionNav';

const { brand } = theme;
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { AgentContactCard } from './AgentContactCard';
import { toPressHandler } from '../../utils/press-handler';
import {
  describeApiError,
  getAgentProfile,
  getAgentTransactionPinStatus,
} from '../../services/agent-api';
import { useAuthStore } from '../../store/auth-store';
import type { RootStackParamList } from '../../navigation/types';

/**
 * Agent Account (V1-AGENT-MOBILE-02 / V1-AGENT-MOBILE-10 / V1-AGENT-MOBILE-11):
 * profile, class, receiving number, transaction PIN status & management,
 * support access, and outlets/terminals.
 * No raw credentials, secrets, or PIN values are ever displayed.
 */
export const AccountScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { agentId, logout, isLoading: isLoggingOut } = useAuthStore();

  const profileQuery = useQuery({
    queryKey: ['agent-profile', agentId],
    queryFn: getAgentProfile,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const pinStatusQuery = useQuery({
    queryKey: ['agent-transaction-pin-status', agentId],
    queryFn: getAgentTransactionPinStatus,
    enabled: !!agentId,
    staleTime: 10_000,
  });
  // GET /agents/me/limits — informational projection of the authoritative limit
  // catalogue; enforcement stays server-side. Never computed on the client.

  const profile = profileQuery.data;
  const pinStatus = pinStatusQuery.data;
  const isRefreshing = profileQuery.isRefetching || pinStatusQuery.isRefetching;

  const refreshAll = () => {
    void profileQuery.refetch();
    void pinStatusQuery.refetch();
  };

  /**
   * ACCOUNT SECTIONS — corrected reading of the approved design.
   *
   * The design DOES split Account into separate screens (A081 contact details, A082 services &
   * limits, A083 outlets & terminals). The earlier version of this file argued the split away and
   * rendered a jump list over one long page instead; that was a misreading of the brief's
   * "do not invent another visual direction", which never forbade approved information
   * architecture.
   *
   * So: three of these chips now NAVIGATE to the approved screens. Two still scroll this page,
   * because the design renders them here (A062 shows profile and security on the overview) or
   * because they are a control rather than a destination (sign out).
   *
   * Every query that used to run on this page still runs — the sub-screens issue their own, and
   * profile/PIN stay here. No card, action, permission gate or testID was dropped; the content
   * moved to the screen that now owns it.
   */
  const scrollRef = useRef<ScrollView>(null);
  const sectionOffsets = useRef<Record<string, number>>({});

  type NavKey = 'overview' | 'security' | 'contact' | 'services' | 'network' | 'help';
  const accountSections: Array<{
    key: NavKey;
    label: string;
    icon: 'shield-account-outline' | 'phone-outline' | 'view-grid-outline' | 'store-marker-outline' | 'lifebuoy' | 'account-outline';
  }> = [
    { key: 'overview', label: 'Overview', icon: 'account-outline' as const },
    { key: 'security', label: 'Security', icon: 'shield-account-outline' as const },
    { key: 'contact', label: 'Contact details', icon: 'phone-outline' as const },
    { key: 'services', label: 'Services & limits', icon: 'view-grid-outline' as const },
    { key: 'network', label: 'Outlets & terminals', icon: 'store-marker-outline' as const },
    { key: 'help', label: 'Support & sign out', icon: 'lifebuoy' as const },
  ];

  const onSectionPress = (key: string) => {
    switch (key) {
      case 'contact':
        navigation.navigate('AccountContactDetails');
        return;
      case 'services':
        navigation.navigate('AccountServicesLimits');
        return;
      case 'network':
        navigation.navigate('AccountOutletsTerminals');
        return;
      case 'help':
        // Support is a tab; sign out lives at the bottom of this page.
        navigation.navigate('Support');
        return;
      default: {
        const y = sectionOffsets.current[key];
        if (typeof y === 'number') {
          scrollRef.current?.scrollTo({ y: Math.max(y - theme.spacing.sm, 0), animated: true });
        }
      }
    }
  };

  const registerSection = (key: string) => (event: { nativeEvent: { layout: { y: number } } }) => {
    sectionOffsets.current[key] = event.nativeEvent.layout.y;
  };

  return (
    <View style={styles.screen}>
    {/*
      The jump list is PINNED above the ScrollView, not a child of it.

      Inside the ScrollView it scrolled away with the content, so after jumping to "Outlets &
      terminals" the control that got you there was off-screen and unreachable — the Agent had to
      scroll back to the top to jump anywhere else. Outside the ScrollView it stays put, which is
      the whole point of a jump list on a page this long. It is also outside the RefreshControl's
      pull area, so a pull-to-refresh drag on the list cannot be misread as a refresh.
    */}
    <AccountSectionNav sections={accountSections} onJump={onSectionPress} />
    <ScrollView
      ref={scrollRef}
      testID="account-scroll"
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refreshAll} />}
    >
      {/* Agent profile */}
      <View onLayout={registerSection('overview')} testID="account-overview-section">
      <Card style={[styles.card, styles.profileCard]} testID="account-profile-card">
        <View style={styles.profileHeading}>
          <View style={styles.profileIcon}>
            <MaterialCommunityIcons name="account-outline" size={28} color={brand.green.main} />
          </View>
          <Text style={styles.profileTitle} accessibilityRole="header">Agent Profile</Text>
        </View>
        {profileQuery.isLoading ? (
          <Text style={styles.muted} testID="account-profile-loading">
            Loading profile...
          </Text>
        ) : profileQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="account-profile-error">
              {describeApiError(profileQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void profileQuery.refetch()}
              testID="account-profile-retry"
            />
          </View>
        ) : (
          <>
            {/*
              The Agent's human identity is their REFERENCE, not the internal UUID.

              The brief restricts raw UUIDs to diagnostics, and it is right to: an Agent reading a
              support call aloud cannot usefully say "f7f95e3e-345b-4f5e-8a76-30b563ebcb87", and
              staff work from the reference anyway. The UUID is kept, but below the reference and
              under its own "Agent ID" label so it reads as the system detail it is. The first thing
              in the profile is now the identifier a person can say out loud.
            */}
            <InfoRow
              label="Reference"
              value={profile?.reference ?? '—'}
              testID="account-reference"
              selectable
            />
            <InfoRow label="Status" value={profile?.status ?? '—'} testID="account-status" />
            <InfoRow
              label="Agent ID"
              value={agentId ?? '—'}
              testID="account-agent-id"
              selectable
            />
            {profile?.agentClass && (
              <InfoRow
                label="Agent class"
                value={`${profile.agentClass.name} (${profile.agentClass.code})`}
                testID="account-class"
              />
            )}
            <InfoRow label="Agent since" value={formatDate(profile?.createdAt)} />
          </>
        )}
      </Card>
      </View>


      {/* Transaction PIN (V1-AGENT-MOBILE-10) */}
      <View onLayout={registerSection('security')} testID="account-security-section">
      <Card style={styles.card} testID="account-pin-card">

        {pinStatusQuery.isLoading ? (
          <View>
            <Text style={styles.sectionTitle}>Transaction PIN</Text>
            <Text style={styles.muted} testID="account-pin-loading">
              Loading PIN status...
            </Text>
          </View>
        ) : pinStatusQuery.isError ? (
          <View>
            <Text style={styles.sectionTitle}>Transaction PIN</Text>
            <Text style={styles.errorText} testID="account-pin-error">
              {describeApiError(pinStatusQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void pinStatusQuery.refetch()}
              testID="account-pin-retry"
            />
          </View>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manage Transaction PIN"
              onPress={() => navigation.navigate('TransactionPinManage')}
              testID="nav-transaction-pin"
              style={styles.actionRow}
            >
              <MaterialCommunityIcons name="dialpad" size={27} color={brand.green.main} />
              <View style={styles.actionCopy}>
                <Text style={styles.actionTitle} testID="account-pin-title">Transaction PIN</Text>
                <Text style={styles.helper}>Set or change your 4-digit PIN</Text>
                <Text style={styles.helper}>Required to authorize Cash→Wallet and Cash→Cash transactions.</Text>
                <View style={[
                  styles.pinBadge,
                  styles.inlinePinBadge,
                  pinStatus?.status === 'ACTIVE' ? styles.pinBadgeActive :
                    pinStatus?.status === 'LOCKED' ? styles.pinBadgeLocked : styles.pinBadgeNotSet,
                ]}>
                  <Text style={styles.pinBadgeText} testID="account-pin-status">
                    {pinStatus?.status ?? 'NOT_SET'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={24} color={brand.green.main} />
            </Pressable>
          </>
        )}
      </Card>

      </View>

      {/* Help & Support (V1-AGENT-MOBILE-11) */}
      <Card style={styles.card} testID="account-support-card">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Contact Support"
          onPress={() => navigation.navigate('Support')}
          testID="nav-support"
          style={styles.actionRow}
        >
          <MaterialCommunityIcons name="lifebuoy" size={27} color={brand.green.main} />
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Contact Support</Text>
            <Text style={styles.helper}>Get help from MonieNaija with your account, terminals, or transactions.</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={24} color={brand.green.main} />
        </Pressable>
      </Card>

      <AgentContactCard key={agentId ?? 'no-agent'} />
      <View onLayout={registerSection('help')}>

      <Button
        loading={isLoggingOut}
        label="Sign out"
        variant="outline"
        onPress={toPressHandler(logout)}
        testID="account-logout"
      />
      </View>
    </ScrollView>

      <AgentTabBar active="Account" onNavigate={(key) => navigation.navigate(key)} />
    </View>
  );
};

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-NG', { year: 'numeric', month: 'short', day: 'numeric' });
}

interface InfoRowProps {
  label: string;
  value: string;
  selectable?: boolean;
  testID?: string;
}

const InfoRow: React.FC<InfoRowProps> = ({ label, value, selectable, testID }) => (
  <View style={styles.infoRow}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text selectable={selectable} style={styles.infoValue} testID={testID}>
      {value}
    </Text>
  </View>
);

/**
 * Renders the server-provided limit projection verbatim (minor units formatted, never
 * recomputed). Only configured buckets are listed; the backend answers with the full
 * agent product vocabulary, and an unconfigured bucket means no limit is assigned —
 * which is stated once, not invented per row.
 */
const styles = StyleSheet.create({
  /** Column so the tab bar sits below the scroll area. */
  screen: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
    backgroundColor: brand.surface.page,
    gap: theme.spacing.md,
  },
  card: {
    marginBottom: theme.spacing.xs,
  },
  profileCard: {
    backgroundColor: brand.green.wash,
    borderColor: brand.green.hairline,
  },
  profileHeading: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, marginBottom: theme.spacing.sm },
  profileIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: brand.surface.page, alignItems: 'center', justifyContent: 'center' },
  profileTitle: { fontSize: theme.typography.sizes.md, fontWeight: theme.typography.weights.semibold, color: brand.ink.strong },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, minHeight: 48 },
  actionCopy: { flex: 1, minWidth: 0 },
  inlinePinBadge: { alignSelf: 'flex-start' },
  actionTitle: { fontSize: theme.typography.sizes.md, fontWeight: theme.typography.weights.semibold, color: brand.ink.strong },
  sectionTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    marginBottom: theme.spacing.sm,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  infoLabel: {
    flexShrink: 0,
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  infoValue: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: brand.ink.body,
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'right',
  },
  pinStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
  },
  pinBadge: {
    borderRadius: theme.radius.lg,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
  },
  pinBadgeActive: {
    backgroundColor: brand.wash.mint,
  },
  pinBadgeNotSet: {
    backgroundColor: brand.wash.cream,
  },
  pinBadgeLocked: {
    backgroundColor: brand.wash.peach,
  },
  pinBadgeText: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginVertical: theme.spacing.xs,
  },
  receivingNumber: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 2,
    color: brand.ink.body,
    fontVariant: ['tabular-nums'],
    marginBottom: theme.spacing.sm,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.neutral.lightGray,
  },
  listRowLast: {
    borderBottomWidth: 0,
  },
  listRowText: {
    flex: 1,
    paddingRight: theme.spacing.md,
  },
  listRowTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.medium,
    color: brand.ink.body,
  },
  listRowMeta: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: 2,
  },
  listRowStatus: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    backgroundColor: theme.colors.feedback.successLight,
    borderRadius: 10,
    paddingVertical: 3,
    paddingHorizontal: theme.spacing.sm,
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
});
