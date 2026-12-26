import React, { useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { AgentTabBar } from '../../../components/AgentTabBar';
import { Button } from '../../../components/Button';
import { LoadingState } from '../../../components/LoadingState';
import { ErrorState } from '../../../components/ErrorState';
import {
  describeSupportError,
  getAgentSupportTickets,
  type AgentSupportTicket,
  type AgentSupportTicketListResponse,
} from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Agent Support Screen (V1-AGENT-MOBILE-11).
 *
 * Displays support overview, support request history, and direct entry points
 * for creating new support requests. Strictly reflects the backend agent support contract.
 */
export const SupportScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { agentId } = useAuthStore();
  const [page, setPage] = useState(1);

  const ticketsQuery = useQuery<AgentSupportTicketListResponse, unknown>({
    queryKey: ['agent-support-tickets', agentId, page],
    queryFn: () => getAgentSupportTickets(page, 20),
    enabled: !!agentId,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });

  const tickets = ticketsQuery.data?.items ?? [];
  const pagination = ticketsQuery.data?.pagination;
  const isRefreshing = ticketsQuery.isRefetching;

  const handleRefresh = () => {
    void ticketsQuery.refetch();
  };

  const renderStatusBadge = (status: string) => {
    let badgeStyle: StyleProp<ViewStyle> = styles.badgeOpen;
    let textStyle: StyleProp<TextStyle> = styles.badgeTextOpen;

    if (status === 'IN_PROGRESS') {
      badgeStyle = styles.badgeInProgress;
      textStyle = styles.badgeTextInProgress;
    } else if (status === 'RESOLVED') {
      badgeStyle = styles.badgeResolved;
      textStyle = styles.badgeTextResolved;
    } else if (status === 'CLOSED') {
      badgeStyle = styles.badgeClosed;
      textStyle = styles.badgeTextClosed;
    }

    return (
      <View style={[styles.badge, badgeStyle]}>
        <Text style={[styles.badgeText, textStyle]}>{status.replace(/_/g, ' ')}</Text>
      </View>
    );
  };

  const renderTicketItem = ({ item }: { item: AgentSupportTicket }) => (
    <TouchableOpacity
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${item.subject}. Reference ${item.reference}. Status ${item.status.replace(/_/g, ' ')}. Category ${formatCategory(item.category)}.`}
      accessibilityHint="Opens case details"
      onPress={() => navigation.navigate('SupportTicketDetail', { ticketId: item.id })}
      testID={`support-ticket-item-${item.id}`}
    >
      <Card style={styles.ticketCard}>
        <MaterialCommunityIcons
          name="clipboard-text-outline"
          size={26}
          color={brand.green.main}
        />
        <View style={styles.ticketContent}>
          <View style={styles.ticketHeader}>
            <Text style={styles.ticketReference} testID={`support-ticket-ref-${item.id}`}>
              {item.reference}
            </Text>
            {renderStatusBadge(item.status)}
          </View>

          <Text style={styles.ticketSubject} numberOfLines={2}>
            {item.subject}
          </Text>

          <View style={styles.ticketFooter}>
            <View style={styles.categoryBadge}>
              <Text style={styles.categoryBadgeText}>{formatCategory(item.category)}</Text>
            </View>
            <Text style={styles.ticketDate}>{formatDate(item.createdAt)}</Text>
          </View>
        </View>
      </Card>
    </TouchableOpacity>
  );

  const renderHeader = () => (
    <View style={styles.headerContainer}>
      <TouchableOpacity
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel="Report a problem. Having an issue with a transaction or your account? Tell us what happened."
        accessibilityHint="Opens the new support request form"
        onPress={() => navigation.navigate('CreateSupportTicket')}
        testID="support-new-ticket-button"
      >
        <Card style={styles.introCard} testID="support-intro-card">
          <MaterialCommunityIcons name="headset" size={34} color={brand.green.main} />
          <View style={styles.introText}>
            <Text style={styles.title}>Report a problem</Text>
            <Text style={styles.description}>
              Having an issue with a transaction or your account? Tell us what happened.
            </Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={24} color={brand.green.main} />
        </Card>
      </TouchableOpacity>

      {ticketsQuery.isError && tickets.length > 0 && (
        <Card style={styles.refreshErrorCard} testID="support-refresh-error">
          <Text style={styles.refreshErrorText}>
            Could not refresh. Showing your last loaded cases.
          </Text>
          <Button label="Retry" variant="outline" size="small" onPress={handleRefresh} />
        </Card>
      )}

      <View style={styles.sectionTitleRow}>
        <Text style={styles.sectionTitle} accessibilityRole="header">My cases</Text>
        {pagination && pagination.total > 0 && (
          <Text style={styles.ticketCountText} testID="support-ticket-count">
            {pagination.total} {pagination.total === 1 ? 'case' : 'cases'}
          </Text>
        )}
      </View>
    </View>
  );

  const renderFooter = () => {
    if (!pagination || pagination.totalPages <= 1) return null;

    return (
      <View style={styles.paginationRow}>
        <Button
          label="Previous"
          variant="outline"
          disabled={page <= 1}
          onPress={() => setPage((p) => Math.max(1, p - 1))}
          style={styles.pageButton}
        />
        <Text style={styles.pageIndicator}>
          Page {pagination.page} of {pagination.totalPages}
        </Text>
        <Button
          label="Next"
          variant="outline"
          disabled={!pagination.hasNextPage}
          onPress={() => setPage((p) => p + 1)}
          style={styles.pageButton}
        />
      </View>
    );
  };

  const renderEmpty = () => {
    if (ticketsQuery.isLoading) return null;

    return (
      <Card style={styles.emptyCard} testID="support-empty-card">
        <MaterialCommunityIcons name="message-text-outline" size={36} color={brand.ink.muted} />
        <Text style={styles.emptyTitle}>No cases yet</Text>
        <Text style={styles.emptyText}>
          You have not reported a problem yet. Tap &quot;Report a problem&quot; above if you need
          help.
        </Text>
      </Card>
    );
  };

  if ((!agentId || ticketsQuery.isLoading) && !ticketsQuery.isRefetching) {
    return (
      <View style={styles.screen}>
        <LoadingState message="Loading support requests…" testID="support-loading" />
        <AgentTabBar active="Support" onNavigate={(key) => navigation.navigate(key)} />
      </View>
    );
  }

  if (ticketsQuery.isError && !tickets.length) {
    return (
      <View style={styles.screen}>
        <ErrorState
          title="Could Not Load Support"
          message={describeSupportError(ticketsQuery.error)}
          onRetry={handleRefresh}
          retryLabel="Retry"
        />
        <AgentTabBar active="Support" onNavigate={(key) => navigation.navigate(key)} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
    <FlatList
      data={tickets}
      keyExtractor={(item) => item.id}
      renderItem={renderTicketItem}
      ListHeaderComponent={renderHeader()}
      ListFooterComponent={renderFooter()}
      ListEmptyComponent={renderEmpty()}
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
      testID="support-ticket-list"
    />
      <AgentTabBar active="Support" onNavigate={(key) => navigation.navigate(key)} />
    </View>
  );
};

function formatCategory(category: string): string {
  switch (category) {
    case 'CASH_IN':
      return 'Cash→Wallet';
    case 'CASH_OUT':
      return 'Wallet→Cash';
    case 'CASH_TO_CASH':
      return 'Cash→Cash';
    case 'AGENT_FUNDING':
      return 'Agent Funding';
    case 'OUTLET':
      return 'Outlet';
    case 'TERMINAL':
      return 'Terminal / POS';
    case 'PIN':
      return 'Transaction PIN';
    case 'AUTHENTICATION':
      return 'Login & Access';
    case 'FUNDING':
      return 'Funding';
    case 'TRANSFER':
      return 'Transfer';
    case 'WALLET':
      return 'Wallet';
    case 'PROFILE':
      return 'Profile';
    case 'OTHER':
      return 'Other Issue';
    default:
      return 'General';
  }
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-NG', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const styles = StyleSheet.create({
  /** Column so the tab bar sits below the list. */
  screen: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    backgroundColor: brand.surface.page,
    gap: theme.spacing.md,
  },
  headerContainer: {
    gap: theme.spacing.md,
    marginBottom: theme.spacing.xs,
  },
  introCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: brand.green.wash,
    borderColor: brand.green.hairline,
    minHeight: 88,
  },
  introText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  refreshErrorCard: {
    gap: theme.spacing.sm,
    backgroundColor: brand.alert.amberWash,
    borderColor: brand.alert.amberWash,
  },
  refreshErrorText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.alert.amberInk,
    lineHeight: 20,
  },
  title: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  description: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  sectionTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
  },
  ticketCountText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
  },
  ticketCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    backgroundColor: brand.surface.page,
    marginBottom: theme.spacing.sm,
  },
  ticketContent: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  ticketHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  ticketReference: {
    flexShrink: 1,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  badge: {
    flexShrink: 0,
    borderRadius: 10,
    paddingVertical: 2,
    paddingHorizontal: theme.spacing.sm,
  },
  badgeOpen: {
    backgroundColor: brand.wash.cream,
  },
  badgeInProgress: {
    backgroundColor: brand.wash.cream,
  },
  badgeResolved: {
    backgroundColor: brand.wash.mint,
  },
  badgeClosed: {
    backgroundColor: brand.wash.peach,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: theme.typography.weights.bold,
  },
  badgeTextOpen: {
    color: brand.alert.amberInk,
  },
  badgeTextInProgress: {
    color: brand.alert.amberInk,
  },
  badgeTextResolved: {
    color: brand.green.dark,
  },
  badgeTextClosed: {
    color: brand.ink.muted,
  },
  ticketSubject: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 19,
  },
  ticketFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: theme.spacing.xs,
  },
  categoryBadge: {
    backgroundColor: brand.surface.page,
    borderRadius: 6,
    paddingVertical: 2,
    paddingHorizontal: theme.spacing.xs,
  },
  categoryBadgeText: {
    fontSize: 10,
    color: brand.ink.body,
    fontWeight: theme.typography.weights.medium,
  },
  ticketDate: {
    fontSize: 10,
    color: brand.ink.muted,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: theme.spacing.xl,
    gap: theme.spacing.xs,
    backgroundColor: brand.surface.page,
  },
  emptyTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
  },
  emptyText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: theme.spacing.lg,
  },
  paginationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: theme.spacing.md,
  },
  pageButton: {
    flex: 1,
    minWidth: 88,
  },
  pageIndicator: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
  },
});
