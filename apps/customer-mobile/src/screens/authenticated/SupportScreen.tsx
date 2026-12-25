import { shortCaseNumber } from '../../utils/case-number';
import React, { useCallback, useState } from 'react';
import {
  FlatList,
  Image,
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
import { SupportContact } from '../../components/SupportContact';
import { ApiClient } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';

// Decorative illustration cropped from approved Customer v8 N31.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const supportEmptyArt = require('../../../assets/support-empty-approved-v8.png');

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

  const showEmpty = tickets.length === 0 && !error;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{showEmpty ? 'Help and support' : 'Your cases'}</Text>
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
            accessibilityRole="button"
            accessibilityLabel={`Open case ${shortCaseNumber(item.reference)}, ${item.subject}, ${statusLabel(item.status)}`}
            onPress={() => navigation.navigate('SupportTicketDetail', { ticketId: item.id })}
            testID={`support-ticket-row-${item.id}`}
          >
            <Card variant="flat" style={styles.ticketCard}>
              <View style={styles.ticketRow}>
                <View style={styles.ticketIcon}>
                  <Feather name="message-circle" size={16} color={theme.colors.board.green} />
                </View>
                <View style={styles.ticketCopy}>
                  <Text style={styles.ticketSubject}>{shortCaseNumber(item.reference)}</Text>
                  <Text style={styles.ticketMeta}>{item.subject}</Text>
                </View>
                <View style={styles.statusChip}>
                  <Text style={[styles.statusBadge, statusStyle(item.status)]}>
                    {statusLabel(item.status)}
                  </Text>
                </View>
                <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
              </View>
              <Text style={styles.ticketDate}>{formatTicketDate(item.createdAt)}</Text>
            </Card>
          </TouchableOpacity>
        )}
        ListFooterComponent={
          !showEmpty ? (
            <View style={styles.reportAction}>
              <Button
                label="Report a problem"
                accessibilityRole="button"
                icon="plus-circle"
                onPress={() => navigation.navigate('CreateSupportTicket')}
              />
              <SupportContact />
            </View>
          ) : null
        }
        ListEmptyComponent={
          error ? null : (
            <View style={styles.emptyContainer}>
              <View style={styles.emptyMessage}>
                <Image
                  source={supportEmptyArt}
                  style={styles.emptyArt}
                  resizeMode="contain"
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  testID="support-empty-illustration"
                />
                <Text style={styles.emptyTitle}>How can we help?</Text>
                <Text style={styles.emptyText}>
                  You haven’t opened any support cases yet. Tell us if something needs attention.
                </Text>
              </View>
            </View>
          )
        }
        contentContainerStyle={styles.listContent}
      />
      {showEmpty && (
        <View style={styles.emptyAction}>
          <Button
            label="Report a problem"
            onPress={() => navigation.navigate('CreateSupportTicket')}
          />
          <SupportContact />
        </View>
      )}
    </SafeAreaView>
  );
};

function formatTicketDate(createdAt: string): string {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleDateString('en-NG');
}

function statusLabel(status: SupportTicket['status']) {
  switch (status) {
    case 'IN_PROGRESS':
      return 'In progress';
    case 'RESOLVED':
      return 'Resolved';
    case 'CLOSED':
      return 'Closed';
    case 'OPEN':
      return 'Open';
    default:
      return 'Status unavailable';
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
      // Approved p22: pale-yellow pill with dark text.
      return {
        color: theme.colors.board.ink,
        backgroundColor: theme.colors.feedback.warningLight,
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
    backgroundColor: theme.colors.neutral.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
  },
  reportAction: { marginTop: theme.spacing.sm },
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
  emptyArt: { width: 168, height: 147 },
  emptyTitle: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    textAlign: 'center',
  },
  emptyContainer: { paddingTop: theme.spacing.xl },
  emptyMessage: { alignItems: 'center', paddingTop: theme.spacing.lg },
  emptyAction: { padding: theme.spacing.lg },
  emptyText: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
    lineHeight: 22,
    marginTop: theme.spacing.sm,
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
