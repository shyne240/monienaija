import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { TabBar } from '../../components/TabBar';
import { TransactionRow } from '../../components/TransactionRow';
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { ApiClient } from '../../services/api-client';
import {
  buildSupportContextForTransaction,
  mapTransactionToRow,
  type TransferListItem,
} from '../../services/transfer-view';
import {
  buildTransactionHistoryQuery,
  isValidHistoryDate,
  transactionHistorySearchFilters,
  type HistoryStatusFilter,
  type TransactionHistoryPage,
} from '../../services/transaction-history';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Transactions'>;

const STATUS_OPTIONS: Array<{ value: HistoryStatusFilter; label: string }> = [
  { value: '', label: 'All' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'REVERSED', label: 'Reversed' },
];

function useDebouncedValue<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function utcDateDaysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/**
 * V1-CUSTOMER-07 — reads from the unified, authenticated, ownership-scoped
 * `GET /customers/me/transactions` projection. Search and filters are sent to
 * the server so they apply before pagination; the client never filters only
 * the current page.
 */
export const TransactionsScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const [transactions, setTransactions] = useState<TransferListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput.trim());
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<HistoryStatusFilter>('');
  const [datePanelOpen, setDatePanelOpen] = useState(false);
  const [statusPanelOpen, setStatusPanelOpen] = useState(false);
  const requestId = useRef(0);

  const dateError = useMemo(() => {
    if (from && !isValidHistoryDate(from)) return 'Use YYYY-MM-DD for the from date.';
    if (to && !isValidHistoryDate(to)) return 'Use YYYY-MM-DD for the to date.';
    if (from && to && from > to) return 'The from date must be on or before the to date.';
    return '';
  }, [from, to]);

  const searchFilters = useMemo(
    () => transactionHistorySearchFilters(debouncedSearch),
    [debouncedSearch],
  );
  const hasActiveFilters = Boolean(debouncedSearch || from || to || status);
  const statusLabel = STATUS_OPTIONS.find((option) => option.value === status)?.label ?? 'All';
  const dateLabel = from || to ? 'Date: Custom' : 'Date: All time';

  const fetchTransactions = useCallback(
    async (pageNum: number, reset = false) => {
      const currentRequest = ++requestId.current;
      if (reset) setIsLoading(true);
      else setIsLoadingMore(true);
      setError('');
      try {
        const result = await ApiClient.get<TransactionHistoryPage>(
          buildTransactionHistoryQuery(pageNum, {
            q: searchFilters.q,
            amount: searchFilters.amount,
            status: status || undefined,
            from: from || undefined,
            to: to || undefined,
          }),
        );
        if (currentRequest !== requestId.current) return;
        const items = result.items || [];
        setTransactions((previous) => (reset ? items : [...previous, ...items]));
        setHasMore(result.pagination?.hasNextPage ?? items.length === 15);
        setPage(pageNum);
      } catch {
        if (currentRequest === requestId.current) {
          setError('Failed to load transactions.');
        }
      } finally {
        if (currentRequest === requestId.current) {
          setIsLoading(false);
          setRefreshing(false);
          setIsLoadingMore(false);
        }
      }
    },
    [from, searchFilters, status, to],
  );

  useEffect(() => {
    if (dateError) {
      requestId.current += 1;
      setTransactions([]);
      setPage(1);
      setHasMore(false);
      setIsLoading(false);
      setRefreshing(false);
      setIsLoadingMore(false);
      return;
    }
    setTransactions([]);
    setPage(1);
    setHasMore(true);
    void fetchTransactions(1, true);
    return () => {
      requestId.current += 1;
    };
  }, [dateError, fetchTransactions]);

  const handleRefresh = () => {
    setRefreshing(true);
    void fetchTransactions(1, true);
  };

  const handleLoadMore = () => {
    if (isLoadingMore || !hasMore || isLoading) return;
    void fetchTransactions(page + 1);
  };

  const clearFilters = () => {
    setSearchInput('');
    setFrom('');
    setTo('');
    setStatus('');
    setDatePanelOpen(false);
    setStatusPanelOpen(false);
  };

  const openTransaction = (item: TransferListItem) => {
    const row = mapTransactionToRow(item);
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
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.controls}>
        <View style={styles.searchWrap}>
          <Feather
            name="search"
            size={18}
            color={theme.colors.neutral.gray}
            style={styles.searchIcon}
          />
          <TextInput
            accessibilityLabel="Search transactions"
            testID="transaction-search"
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search recipients, reference or amount"
            placeholderTextColor={theme.colors.neutral.gray}
            style={styles.search}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>

        <View style={styles.filterRow}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ selected: datePanelOpen || Boolean(from || to) }}
            testID="history-date-filter"
            onPress={() => {
              setDatePanelOpen((open) => !open);
              setStatusPanelOpen(false);
            }}
            style={[styles.filterChip, (datePanelOpen || from || to) && styles.filterChipActive]}
          >
            <Feather
              name="calendar"
              size={15}
              color={
                datePanelOpen || from || to
                  ? theme.colors.board.green
                  : theme.colors.board.greenDeep
              }
            />
            <Text
              style={[
                styles.filterChipText,
                (datePanelOpen || from || to) && styles.filterChipTextActive,
              ]}
            >
              {dateLabel}
            </Text>
            <Feather
              name="chevron-down"
              size={15}
              color={theme.colors.board.greenDeep}
              style={styles.chipChevron}
            />
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ selected: statusPanelOpen || Boolean(status) }}
            testID="history-status-filter"
            onPress={() => {
              setStatusPanelOpen((open) => !open);
              setDatePanelOpen(false);
            }}
            style={[styles.filterChip, (statusPanelOpen || status) && styles.filterChipActive]}
          >
            <Feather
              name="filter"
              size={15}
              color={
                statusPanelOpen || status ? theme.colors.board.green : theme.colors.board.greenDeep
              }
            />
            <Text
              style={[
                styles.filterChipText,
                (statusPanelOpen || status) && styles.filterChipTextActive,
              ]}
            >
              Status: {statusLabel}
            </Text>
            <Feather
              name="chevron-down"
              size={15}
              color={theme.colors.board.greenDeep}
              style={styles.chipChevron}
            />
          </TouchableOpacity>
          {hasActiveFilters ? (
            <TouchableOpacity
              accessibilityRole="button"
              testID="history-clear-filters"
              onPress={clearFilters}
              hitSlop={8}
            >
              <Text style={styles.clearText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {datePanelOpen ? (
          <View style={styles.filterPanel} testID="history-date-panel">
            <View style={styles.dateRow}>
              <View style={styles.dateField}>
                <Text style={styles.fieldLabel}>From</Text>
                <TextInput
                  accessibilityLabel="From date"
                  testID="history-from-date"
                  value={from}
                  onChangeText={setFrom}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.colors.neutral.gray}
                  style={styles.dateInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View style={styles.dateField}>
                <Text style={styles.fieldLabel}>To</Text>
                <TextInput
                  accessibilityLabel="To date"
                  testID="history-to-date"
                  value={to}
                  onChangeText={setTo}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.colors.neutral.gray}
                  style={styles.dateInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            </View>
            <View style={styles.presetRow}>
              <Button
                label="Last 7 days"
                size="small"
                variant="outline"
                onPress={() => {
                  setFrom(utcDateDaysAgo(6));
                  setTo(utcDateDaysAgo(0));
                }}
              />
              <Button
                label="Last 30 days"
                size="small"
                variant="outline"
                onPress={() => {
                  setFrom(utcDateDaysAgo(29));
                  setTo(utcDateDaysAgo(0));
                }}
              />
              <Button
                label="All time"
                size="small"
                variant="text"
                onPress={() => {
                  setFrom('');
                  setTo('');
                }}
              />
            </View>
          </View>
        ) : null}

        {statusPanelOpen ? (
          <View style={styles.filterPanel} testID="history-status-panel">
            <View style={styles.presetRow}>
              {STATUS_OPTIONS.map((option) => (
                <TouchableOpacity
                  key={option.value || 'ALL'}
                  accessibilityRole="button"
                  accessibilityState={{ selected: status === option.value }}
                  testID={`history-status-${(option.value || 'all').toLowerCase()}`}
                  onPress={() => setStatus(option.value)}
                  style={[styles.statusChip, status === option.value && styles.statusChipActive]}
                >
                  <Text
                    style={[
                      styles.statusChipText,
                      status === option.value && styles.statusChipTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {dateError ? <Text style={styles.filterError}>{dateError}</Text> : null}
        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
            <Button label="Retry" size="small" variant="outline" onPress={handleRefresh} />
          </View>
        ) : null}
      </View>

      <FlatList
        data={transactions}
        keyExtractor={(item) => item.id ?? item.transferId}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[theme.colors.board.green]}
          />
        }
        renderItem={({ item }) => {
          const row = mapTransactionToRow(item);
          return (
            <TransactionRow
              amountMinor={row.amountMinor}
              createdAt={row.createdAt}
              currency={row.currency}
              id={row.id}
              narration={row.narration}
              nothingDebited={row.nothingDebited}
              reference={row.reference}
              sign={row.sign}
              status={row.status}
              onPress={() => openTransaction(item)}
              onGetHelp={() => {
                const context = buildSupportContextForTransaction(item);
                navigation.navigate('CreateSupportTicket', context);
              }}
            />
          );
        }}
        ListEmptyComponent={
          isLoading ? (
            <LoadingState message="Fetching transaction history…" />
          ) : (
            <View style={styles.stateContainer}>
              {hasActiveFilters ? (
                <View style={styles.emptyIllustration}>
                  <Feather name="search" size={30} color={theme.colors.board.green} />
                </View>
              ) : null}
              <Text style={styles.emptyTitle}>
                {hasActiveFilters
                  ? 'No matching transactions'
                  : 'Your first transaction starts here'}
              </Text>
              <Text style={styles.stateText}>
                {hasActiveFilters
                  ? 'Try a different recipient, reference, amount, date or status.'
                  : 'Your wallet activity will appear here when you send or receive money.'}
              </Text>
              {hasActiveFilters ? (
                <Button
                  label="Clear filters"
                  testID="history-empty-clear"
                  variant="outline"
                  onPress={clearFilters}
                />
              ) : null}
            </View>
          )
        }
        ListFooterComponent={
          hasMore && transactions.length > 0 ? (
            <Button
              loading={isLoadingMore}
              label="Load More Transactions"
              style={styles.loadMoreBtn}
              variant="outline"
              onPress={handleLoadMore}
            />
          ) : null
        }
        contentContainerStyle={styles.listContent}
      />
      <TabBar active="History" />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.neutral.white,
  },
  controls: {
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.sm,
    backgroundColor: theme.colors.neutral.white,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.neutral.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 14,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.sm,
  },
  searchIcon: {
    marginRight: theme.spacing.sm,
  },
  search: {
    flex: 1,
    backgroundColor: 'transparent',
    paddingVertical: theme.spacing.md,
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.base,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.board.mintChip,
    borderRadius: 999,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm + 1,
  },
  filterChipActive: {
    borderColor: theme.colors.board.green,
    backgroundColor: theme.colors.board.mint,
  },
  filterChipText: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
  },
  filterChipTextActive: {
    color: theme.colors.board.greenDeep,
  },
  chipChevron: {
    marginLeft: theme.spacing.xs,
  },
  clearText: {
    color: theme.colors.board.green,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
  },
  filterPanel: {
    marginTop: theme.spacing.sm,
    backgroundColor: theme.colors.surface.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 14,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  dateRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  dateField: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  fieldLabel: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.medium,
  },
  dateInput: {
    borderWidth: 1,
    borderColor: theme.colors.surface.hairline,
    borderRadius: 8,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    color: theme.colors.neutral.charcoal,
    fontSize: theme.typography.sizes.sm,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  statusChip: {
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.board.mintChip,
    borderRadius: 999,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  statusChipActive: {
    backgroundColor: theme.colors.board.green,
    borderColor: theme.colors.board.green,
  },
  statusChipText: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.medium,
  },
  statusChipTextActive: {
    color: theme.colors.neutral.white,
  },
  filterError: {
    marginTop: theme.spacing.sm,
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
  },
  errorBanner: {
    marginTop: theme.spacing.sm,
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.feedback.error,
    gap: theme.spacing.sm,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
  },
  listContent: {
    paddingTop: theme.spacing.xs,
    paddingBottom: theme.spacing.huge,
  },
  emptyIllustration: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: theme.colors.board.mintSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.sm,
  },
  stateContainer: {
    paddingVertical: theme.spacing.huge,
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  stateText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
  },
  emptyTitle: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    textAlign: 'center',
  },
  loadMoreBtn: {
    marginTop: theme.spacing.lg,
    marginBottom: theme.spacing.xl,
  },
});
