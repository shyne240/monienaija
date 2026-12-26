import React, { useCallback, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Card } from '../../components/Card';
import { LoadingState } from '../../components/LoadingState';
import type { RootStackParamList } from '../../navigation/types';
import { ApiClient } from '../../services/api-client';
import { markInboxSeen } from '../../services/money-alerts';
import { useAuthStore } from '../../store/auth-store';

/**
 * ARENA 22 — Customer notification history (in-app inbox).
 *
 * This is the EXISTING backend surface, reused rather than duplicated:
 * `GET /customers/me/notifications` (see `src/notification/notification-inbox.controller.ts` and
 * `NotificationInboxService`, which is already covered by its own integration suite). The screen
 * adds no new endpoint and no new delivery path.
 *
 * Why it matters for push: a push notification is only a prompt. The authoritative record of what
 * happened — and the full, unmasked wording that the lock screen deliberately masks — lives here,
 * behind the customer's authenticated session. A tap that opens this screen therefore fetches
 * everything again from the API; nothing is rendered from push payload data.
 *
 * The screen never shows delivery mechanics: the backend already reduces each item to a
 * user-facing `channel`/`status` pair and a public `reference`, and financial detail is whatever
 * the server included in the approved message.
 */

interface NotificationInboxItem {
  id: string;
  type: string;
  category: string;
  title: string;
  message: string;
  createdAt: string;
  reference: string | null;
  channel: string;
  status: string;
  /** Present when the message is about one transaction. */
  transactionId?: string;
}

interface NotificationInboxResponse {
  items: NotificationInboxItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
  };
}

const PAGE_SIZE = 20;

/** Customer-facing channel label. Never the provider name or a delivery mechanism. */
export function channelLabel(channel: string): string {
  switch (channel) {
    case 'PUSH':
      return 'App notification';
    case 'SMS':
      return 'SMS';
    case 'EMAIL':
      return 'Email';
    case 'IN_APP':
      return 'In app';
    default:
      return 'Notification';
  }
}

export const NotificationsScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [items, setItems] = useState<NotificationInboxItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (nextPage: number, mode: 'replace' | 'append') => {
    try {
      setError('');
      const result = await ApiClient.get<NotificationInboxResponse>(
        `/customers/me/notifications?page=${nextPage}&limit=${PAGE_SIZE}`,
      );
      const fresh = Array.isArray(result?.items) ? result.items : [];
      setItems((current) => (mode === 'replace' ? fresh : [...current, ...fresh]));
      setPage(nextPage);
      setHasNextPage(Boolean(result?.pagination?.hasNextPage));
      const customerId = useAuthStore.getState().customerId;
      if (mode === 'replace' && customerId) void markInboxSeen(customerId, fresh[0]?.createdAt);
    } catch {
      // A failed read is reported as a failed read; the list is never back-filled with cached or
      // invented notifications.
      setError('Could not load your notifications. Pull down to try again.');
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(1, 'replace');
    }, [load]),
  );

  const handleRefresh = () => {
    setRefreshing(true);
    void load(1, 'replace');
  };

  const handleEndReached = () => {
    if (!hasNextPage || isLoadingMore) return;
    setIsLoadingMore(true);
    void load(page + 1, 'append');
  };

  if (isLoading) {
    return <LoadingState message="Loading your notifications..." />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.subtitle}>Money in, money out, support and news from MonieNaija.</Text>
      </View>

      {!!error && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        testID="notifications-list"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[theme.colors.primary.main]}
          />
        }
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.4}
        renderItem={({ item }) => (
          <Card variant="flat" style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>{item.title}</Text>
              {item.channel === 'IN_APP' ? null : (
                <Text style={styles.cardChannel}>{channelLabel(item.channel)}</Text>
              )}
            </View>
            <Text style={styles.cardMessage}>{item.message}</Text>
            <Text style={styles.cardMeta}>
              {formatTimestamp(item.createdAt)}
              {item.reference ? ` · ${item.reference}` : ''}
            </Text>
            {item.transactionId ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`View ${item.title}`}
                hitSlop={8}
                style={styles.view}
                onPress={() =>
                  navigation.navigate('TransactionDetail', {
                    transactionId: item.transactionId as string,
                  })
                }
              >
                <Text style={styles.viewText}>View transaction</Text>
              </TouchableOpacity>
            ) : null}
          </Card>
        )}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>
              You have no notifications yet. Transaction and support updates will appear here.
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
      />
    </SafeAreaView>
  );
};

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  header: { paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.md },
  title: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
  },
  subtitle: {
    marginTop: theme.spacing.xs,
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  errorBanner: {
    margin: theme.spacing.md,
    padding: theme.spacing.sm,
    borderRadius: 8,
    backgroundColor: theme.colors.feedback.errorLight,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
  },
  listContent: { padding: theme.spacing.md },
  card: { marginBottom: theme.spacing.sm },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  cardTitle: {
    flex: 1,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
  },
  cardChannel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    textTransform: 'uppercase',
  },
  cardMessage: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },
  cardMeta: {
    marginTop: theme.spacing.xs,
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  view: { alignSelf: 'flex-start', paddingTop: theme.spacing.sm },
  viewText: {
    color: theme.colors.board.green,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
  },
  emptyContainer: { padding: theme.spacing.lg, alignItems: 'center' },
  emptyText: {
    textAlign: 'center',
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
});
