import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../theme';
import { AgentTabBar } from '../../components/AgentTabBar';

const { brand } = theme;
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { TransactionRow } from '../../components/TransactionRow';
import {
  describeApiError,
  getAgentTransactions,
  type AgentHistoryItem,
  type AgentHistoryType,
} from '../../services/agent-api';
import { useAuthStore } from '../../store/auth-store';
import type { RootStackParamList } from '../../navigation/types';

/**
 * Unified Agent transaction history (V1-AGENT-MOBILE-06).
 * GET /agents/me/transactions is the SOLE source (no second history system,
 * no invented detail endpoint, no polling — pull-to-refresh + load-more only).
 * Bounded honesty: renders exactly what the server page returns.
 */

const PAGE_LIMIT = 20;
const MAX_BACKEND_LIMIT = 100;

const FILTERS: ReadonlyArray<{ label: string; type: AgentHistoryType | undefined }> = [
  { label: 'All', type: undefined },
  { label: 'Send Money', type: 'WALLET_TRANSFER' },
  { label: 'Cash→Wallet', type: 'CASH_IN' },
  { label: 'Wallet→Cash', type: 'CASH_OUT' },
  { label: 'Cash→Cash sent', type: 'CASH_TO_CASH' },
  { label: 'Cash→Cash claim', type: 'CASH_TO_CASH_CLAIM' },
  { label: 'Bank transfer', type: 'EXTERNAL_BANK_TRANSFER' },
  { label: 'Funding', type: 'AGENT_FUNDING' },
  { label: 'Defunding', type: 'AGENT_DEFUNDING' },
];

export const TransactionsScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();
  const [activeType, setActiveType] = useState<AgentHistoryType | undefined>(undefined);
  const [pageLimit, setPageLimit] = useState(PAGE_LIMIT);
  const [overflowPage, setOverflowPage] = useState(1);
  const [overflowItems, setOverflowItems] = useState<AgentHistoryItem[]>([]);
  const [overflowHasNext, setOverflowHasNext] = useState<boolean | null>(null);
  const [loadingOverflow, setLoadingOverflow] = useState(false);
  const [overflowError, setOverflowError] = useState('');

  const historyQuery = useQuery({
    queryKey: ['agent-transactions', agentId, activeType ?? 'ALL', pageLimit],
    queryFn: () => getAgentTransactions({ page: 1, limit: pageLimit, type: activeType }),
    enabled: !!agentId,
    staleTime: 30_000,
  });

  useEffect(() => {
    setOverflowPage(1);
    setOverflowItems([]);
    setOverflowHasNext(null);
    setOverflowError('');
  }, [agentId, activeType]);

  const items = useMemo(() => {
    const first = historyQuery.data?.items ?? [];
    if (overflowItems.length === 0) return first;
    const seen = new Set(first.map((row) => row.id));
    const merged = [...first];
    for (const row of overflowItems) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        merged.push(row);
      }
    }
    return merged;
  }, [historyQuery.data, overflowItems]);

  const pagination = historyQuery.data?.pagination;
  const hasNextPage = overflowHasNext ?? pagination?.hasNextPage ?? false;

  const loadMore = async () => {
    if (!hasNextPage || loadingOverflow) return;
    if (pageLimit < MAX_BACKEND_LIMIT) {
      setPageLimit((n) => Math.min(MAX_BACKEND_LIMIT, n + PAGE_LIMIT));
      return;
    }
    const nextPage = overflowPage + 1;
    setLoadingOverflow(true);
    setOverflowError('');
    try {
      const next = await getAgentTransactions({
        page: nextPage,
        limit: MAX_BACKEND_LIMIT,
        type: activeType,
      });
      queryClient.setQueryData(
        ['agent-transactions', agentId, activeType ?? 'ALL', MAX_BACKEND_LIMIT, nextPage],
        next,
      );
      setOverflowPage(nextPage);
      setOverflowItems((prev) => [...prev, ...next.items]);
      setOverflowHasNext(next.pagination.hasNextPage);
    } catch (err) {
      setOverflowError(describeApiError(err));
    } finally {
      setLoadingOverflow(false);
    }
  };

  const selectFilter = (type: AgentHistoryType | undefined) => {
    setActiveType(type);
    setPageLimit(PAGE_LIMIT);
    setOverflowPage(1);
    setOverflowItems([]);
    setOverflowHasNext(null);
    setOverflowError('');
  };

  const handleRefresh = () => {
    setOverflowPage(1);
    setOverflowItems([]);
    setOverflowHasNext(null);
    setOverflowError('');
    void historyQuery.refetch();
  };

  const openReceipt = (item: AgentHistoryItem) => {
    navigation.navigate('TransactionReceipt', { itemId: item.id, filter: activeType });
  };

  const listHeader = (
    <View>
      <Text style={styles.title}>Transaction History</Text>
      <Text style={styles.helper}>
        Server-recorded entries across all your Agent services. Pull to refresh.
      </Text>
      <View style={styles.filters} testID="history-filters">
        {FILTERS.map((filter) => {
          const active = activeType === filter.type;
          return (
            <TouchableOpacity
              key={filter.label}
              style={[styles.filterChip, active && styles.filterChipActive]}
              onPress={() => selectFilter(filter.type)}
              accessibilityRole="button"
              testID={`filter-${filter.type ?? 'ALL'}`.toLowerCase()}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {filter.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  if (historyQuery.isLoading) {
    return <LoadingState message="Loading Agent transaction history..." />;
  }

  if (historyQuery.isError) {
    return (
      <ErrorState
        title="Could not load transaction history"
        message={describeApiError(historyQuery.error)}
        onRetry={() => void historyQuery.refetch()}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <FlatList<AgentHistoryItem>
        data={items}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => <TransactionRow item={item} onPress={() => openReceipt(item)} />}
        refreshControl={
          <RefreshControl refreshing={historyQuery.isRefetching} onRefresh={handleRefresh} />
        }
        ListEmptyComponent={
          <View style={styles.empty} testID="history-empty">
            <Text style={styles.emptyTitle}>No transactions yet</Text>
            <Text style={styles.emptyText}>
              {activeType
                ? 'No transactions of this type yet. Try a different filter.'
                : 'Your executed Agent transactions will appear here.'}
            </Text>
          </View>
        }
        ListFooterComponent={
          hasNextPage ? (
            <View style={{ gap: theme.spacing.xs }}>
              {overflowError ? (
                <Text
                  style={{
                    color: theme.colors.feedback.error,
                    fontSize: theme.typography.sizes.sm,
                  }}
                  testID="history-overflow-error"
                >
                  {overflowError}
                </Text>
              ) : null}
              <Button
                label={loadingOverflow ? 'Loading…' : 'Load more'}
                loading={loadingOverflow}
                variant="outline"
                onPress={() => void loadMore()}
                testID="history-load-more"
              />
            </View>
          ) : null
        }
      />
      <AgentTabBar active="History" onNavigate={(key) => navigation.navigate(key)} />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.surface.page },
  list: {
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
  },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
    marginTop: 4,
    marginBottom: theme.spacing.md,
  },
  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  filterChip: {
    borderRadius: 14,
    paddingVertical: 4,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.neutral.lightGray,
  },
  filterChipActive: {
    backgroundColor: theme.colors.primary.main,
  },
  filterText: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
  },
  filterTextActive: {
    color: theme.colors.neutral.white,
  },
  empty: { alignItems: 'center', marginTop: theme.spacing.xxl },
  emptyTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    marginBottom: theme.spacing.xs,
  },
  emptyText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
    lineHeight: 20,
  },
});
