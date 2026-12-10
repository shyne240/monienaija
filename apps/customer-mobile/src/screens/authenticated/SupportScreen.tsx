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
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Feather } from '@expo/vector-icons';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LoadingState } from '../../components/LoadingState';
import { ApiClient } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Support'>;

interface SupportTicket {
  id: string;
  reference: string;
  subject: string;
  category: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  createdAt: string;
}

/**
 * V1-CUSTOMER-02 — Customer support ticket list.
 *
 * Calls the real, authenticated, ownership-scoped
 * `GET /customers/me/support/tickets`. This is deliberately separate from
 * the financial control plane (no wallet/transfer mutation is possible from
 * this screen) and makes no SLA promises.
 */
export const SupportScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const fetchTickets = useCallback(async () => {
    try {
      setError('');
      const result = await ApiClient.get<{ items: SupportTicket[] }>(
        '/customers/me/support/tickets?page=1&limit=50',
      );
      setTickets(result.items || []);
    } catch (err: any) {
      setError('Failed to load support tickets.');
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchTickets();
    }, [fetchTickets]),
  );

  const handleRefresh = () => {
    setRefreshing(true);
    fetchTickets();
  };

  if (isLoading) {
    return <LoadingState message="Loading your support tickets..." />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Your cases</Text>
        <Button
          label="Report a problem"
          onPress={() => navigation.navigate('CreateSupportTicket')}
        />
      </View>

      {!!error && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <FlatList
        data={tickets}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[theme.colors.board.green]}
          />
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate('SupportTicketDetail', { ticketId: item.id })}
            testID={`support-ticket-row-${item.id}`}
          >
            <Card variant="flat" style={styles.ticketCard}>
              <View style={styles.ticketRow}>
                <View style={styles.ticketIcon}>
                  <Feather name="message-circle" size={16} color={theme.colors.board.green} />
                </View>
                <View style={styles.ticketCopy}>
                  <Text style={styles.ticketSubject}>{item.subject}</Text>
                  <Text style={styles.ticketMeta}>
                    {item.reference} · {item.category.replace(/_/g, ' ')}
                  </Text>
                </View>
                <View style={styles.statusChip}>
                  <Text style={[styles.statusBadge, statusStyle(item.status)]}>
                    {statusLabel(item.status)}
                  </Text>
                </View>
              </View>
              <Text style={styles.ticketDate}>
                {new Date(item.createdAt).toLocaleDateString('en-NG')}
              </Text>
            </Card>
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>You have not raised any support tickets yet.</Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
      />
    </SafeAreaView>
  );
};

function statusLabel(status: SupportTicket['status']) {
  switch (status) {
    case 'IN_PROGRESS':
      return 'In progress';
    case 'RESOLVED':
      return 'Resolved';
    case 'CLOSED':
      return 'Closed';
    default:
      return 'Open';
  }
}

function statusStyle(status: SupportTicket['status']) {
  switch (status) {
    case 'RESOLVED':
    case 'CLOSED':
      return {
        color: theme.colors.board.pillInk,
        backgroundColor: theme.colors.board.pill,
      };
    case 'IN_PROGRESS':
      return {
        color: theme.colors.board.orange,
        backgroundColor: theme.colors.board.peach,
      };
    default:
      return {
        color: theme.colors.board.greenDeep,
        backgroundColor: theme.colors.board.mintChip,
      };
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.neutral.white,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  title: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  ticketIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: theme.colors.board.tileMint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ticketCopy: { flex: 1, marginHorizontal: theme.spacing.sm },
  statusChip: {
    flexDirection: 'row',
  },
  listContent: {
    padding: theme.spacing.lg,
    paddingTop: 0,
  },
  ticketCard: {
    marginBottom: theme.spacing.sm,
  },
  ticketRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ticketSubject: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
    flexShrink: 1,
  },
  statusBadge: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  ticketMeta: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginTop: theme.spacing.xxs,
  },
  ticketDate: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    marginTop: theme.spacing.xxs,
  },
  emptyContainer: {
    paddingVertical: theme.spacing.huge,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.gray,
    textAlign: 'center',
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    marginHorizontal: theme.spacing.lg,
    marginBottom: theme.spacing.md,
    borderRadius: 8,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
  },
});
