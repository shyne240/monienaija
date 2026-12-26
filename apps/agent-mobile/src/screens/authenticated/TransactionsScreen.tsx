import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../theme';
import { AgentTabBar } from '../../components/AgentTabBar';

const { brand } = theme;
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { TransactionRow, historyTypeLabel } from '../../components/TransactionRow';
import {
  describeApiError,
  getAgentTransactions,
  type AgentHistoryItem,
  type AgentHistoryType,
} from '../../services/agent-api';
import { formatNairaFromMinor } from '../../utils/format';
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
  { label: 'Send money', type: 'WALLET_TRANSFER' },
  { label: 'Cash-in', type: 'CASH_IN' },
  { label: 'Cash-out', type: 'CASH_OUT' },
  { label: 'Send cash', type: 'CASH_TO_CASH' },
  { label: 'Claim cash', type: 'CASH_TO_CASH_CLAIM' },
  { label: 'Transfer to bank', type: 'EXTERNAL_BANK_TRANSFER' },
  { label: 'Float added', type: 'AGENT_FUNDING' },
  { label: 'Float returned', type: 'AGENT_DEFUNDING' },
];

export const TransactionsScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();
  const filterRail = useRef<ScrollView>(null);
  const filterOffset = useRef(0);
  const [activeType, setActiveType] = useState<AgentHistoryType | undefined>(undefined);
  const [pageLimit, setPageLimit] = useState(PAGE_LIMIT);
  const [overflowPage, setOverflowPage] = useState(1);
  const [overflowItems, setOverflowItems] = useState<AgentHistoryItem[]>([]);
  const [overflowHasNext, setOverflowHasNext] = useState<boolean | null>(null);
  const [loadingOverflow, setLoadingOverflow] = useState(false);
  const [overflowError, setOverflowError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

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

  // T13: the history contract has no server search parameter (page/limit/type
  // only), so search is honestly scoped to rows already loaded on this screen.
  // It never implies older, unloaded history was searched; Load more stays
  // available while a query is active so the Agent can widen the loaded set.
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    if (!normalizedQuery) return items;
    return items.filter((item) => {
      const phone =
        item.counterparty?.type === 'CUSTOMER' ? (item.counterparty.beneficiaryPhone ?? '') : '';
      const name = item.counterparty && 'name' in item.counterparty ? (item.counterparty.name ?? '') : '';
      // The amount is searchable the way it is shown ("2,500.00") and the way people type it ("2500").
      const amount = formatNairaFromMinor(item.amountMinor);
      const haystack = [
        item.reference ?? '',
        item.type,
        historyTypeLabel(item.type),
        item.status,
        item.narration ?? '',
        phone,
        name,
        amount,
        amount.replace(/,/g, ''),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [items, normalizedQuery]);

  // Board 07 groups rows under Today / Yesterday / date headings. Grouping is
  // presentational only: server order is preserved within and across groups.
  const sections = useMemo(() => {
    const grouped: Array<{ title: string; data: AgentHistoryItem[] }> = [];
    for (const item of visibleItems) {
      const title = historyDayLabel(item.createdAt);
      const last = grouped[grouped.length - 1];
      if (last && last.title === title) last.data.push(item);
      else grouped.push({ title, data: [item] });
    }
    return grouped;
  }, [visibleItems]);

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
      <Text style={styles.title} accessibilityRole="header">
        Transaction history
      </Text>
      <Text style={styles.helper}>
        Pull down to refresh.
      </Text>
      <View style={styles.searchRow}>
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search name, number or amount"
          placeholderTextColor={brand.ink.muted}
          style={styles.searchInput}
          accessibilityLabel="Search name, number or amount"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          testID="history-search"
        />
        {!!searchQuery && (
          <TouchableOpacity
            onPress={() => setSearchQuery('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            style={styles.clearSearch}
            testID="history-search-clear"
          >
            <Text style={styles.clearSearchText}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>
      {!!normalizedQuery && (
        <Text
          style={styles.searchScope}
          accessibilityLiveRegion="polite"
          testID="history-search-scope"
        >
          {visibleItems.length} of {items.length} found. Load more to search older ones.
        </Text>
      )}
      <ScrollView
        ref={filterRail}
        horizontal
        onScroll={(event) => {
          filterOffset.current = event.nativeEvent.contentOffset.x;
        }}
        scrollEventThrottle={16}
        onLayout={() => filterRail.current?.scrollTo({ x: filterOffset.current, animated: false })}
        showsHorizontalScrollIndicator
        contentContainerStyle={styles.filters}
        testID="history-filters"
        accessibilityLabel="Transaction type filters; scroll to see more"
      >
        {FILTERS.map((filter) => {
          const active = activeType === filter.type;
          return (
            <TouchableOpacity
              key={filter.label}
              style={[styles.filterChip, active && styles.filterChipActive]}
              onPress={() => selectFilter(filter.type)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`Filter: ${filter.label}`}
              testID={`filter-${filter.type ?? 'ALL'}`.toLowerCase()}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {filter.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  if (historyQuery.isLoading) {
    return (
      <View style={styles.screen}>
        <Text style={[styles.title, styles.stateTitle]} accessibilityRole="header">
          Transaction history
        </Text>
        <LoadingState message="Loading…" />
        <AgentTabBar active="History" onNavigate={(key) => navigation.navigate(key)} />
      </View>
    );
  }

  if (historyQuery.isError) {
    return (
      <View style={styles.screen}>
        <Text style={[styles.title, styles.stateTitle]} accessibilityRole="header">
          Transaction history
        </Text>
        <ErrorState
          title="We could not load your history"
          message={describeApiError(historyQuery.error)}
          onRetry={() => void historyQuery.refetch()}
        />
        <AgentTabBar active="History" onNavigate={(key) => navigation.navigate(key)} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <SectionList<AgentHistoryItem>
        sections={sections}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <Text
            style={styles.dayHeading}
            accessibilityRole="header"
            testID={`history-day-${section.title}`}
          >
            {section.title}
          </Text>
        )}
        renderItem={({ item }) => <TransactionRow item={item} onPress={() => openReceipt(item)} />}
        refreshControl={
          <RefreshControl refreshing={historyQuery.isRefetching} onRefresh={handleRefresh} />
        }
        ListEmptyComponent={
          <View style={styles.empty} testID="history-empty">
            <Text style={styles.emptyTitle}>
              {normalizedQuery ? 'Nothing found' : 'No transactions yet'}
            </Text>
            <Text style={styles.emptyText}>
              {normalizedQuery
                ? 'Nothing matches your search. Clear it, or load more to search older ones.'
                : activeType
                  ? 'Nothing of this kind yet. Choose another filter.'
                  : 'Your transactions will show here.'}
            </Text>
            {!!normalizedQuery && (
              <Button
                label="Clear search"
                variant="outline"
                onPress={() => setSearchQuery('')}
                testID="history-empty-clear-search"
              />
            )}
            {!normalizedQuery && !!activeType && (
              <Button
                label="Show all transactions"
                variant="outline"
                onPress={() => selectFilter(undefined)}
                testID="history-empty-clear-filter"
              />
            )}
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

function historyDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Earlier';
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = new Date();
  const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diffDays = Math.round((todayDay.getTime() - day.getTime()) / 86_400_000);
  const dateText = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  if (diffDays === 0) return `Today, ${dateText}`;
  if (diffDays === 1) return `Yesterday, ${dateText}`;
  return dateText;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.surface.page },
  list: {
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  stateTitle: { marginHorizontal: theme.spacing.lg, marginTop: theme.spacing.lg },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
    marginTop: 4,
    marginBottom: theme.spacing.md,
  },
  filters: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.md,
    backgroundColor: brand.surface.page,
    paddingHorizontal: theme.spacing.md,
    color: brand.ink.strong,
    fontSize: theme.typography.sizes.base,
  },
  clearSearch: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.sm,
  },
  clearSearchText: {
    color: brand.green.main,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
  },
  searchScope: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
    marginBottom: theme.spacing.sm,
  },
  dayHeading: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    marginTop: theme.spacing.md,
    marginBottom: theme.spacing.xs,
  },
  filterChip: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: brand.border.base,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: brand.surface.page,
  },
  filterChipActive: {
    backgroundColor: brand.green.main,
    borderColor: brand.green.main,
  },
  filterText: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
  },
  filterTextActive: {
    color: theme.colors.neutral.white,
  },
  empty: { alignItems: 'center', marginTop: theme.spacing.xxl, gap: theme.spacing.md, paddingHorizontal: theme.spacing.md },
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
