import React, { useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type { RouteProp} from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { LoadingState } from '../../../components/LoadingState';
import { ErrorState } from '../../../components/ErrorState';
import {
  createAgentSupportTicketMessage,
  describeSupportError,
  getAgentSupportTicket,
  getAgentSupportTicketMessages,
  type AgentSupportTicket,
  type AgentSupportTicketMessage,
} from '../../../services/agent-api';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Agent Support Ticket Detail & Messaging Screen (V1-AGENT-MOBILE-11).
 *
 * Displays ticket metadata, description, chronological message thread,
 * and allows sending replies to the support team.
 */
export const SupportTicketDetailScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'SupportTicketDetail'>>();
  const ticketId = route.params.ticketId;
  const queryClient = useQueryClient();

  const [replyText, setReplyText] = useState('');
  const [replyError, setReplyError] = useState('');

  const ticketQuery = useQuery<AgentSupportTicket, unknown>({
    queryKey: ['agent-support-ticket', ticketId],
    queryFn: () => getAgentSupportTicket(ticketId),
    staleTime: 15_000,
  });

  const messagesQuery = useQuery<AgentSupportTicketMessage[], unknown>({
    queryKey: ['agent-support-ticket-messages', ticketId],
    queryFn: () => getAgentSupportTicketMessages(ticketId),
    staleTime: 10_000,
  });

  const replyMutation = useMutation<AgentSupportTicketMessage, unknown, string>({
    mutationFn: (body) => createAgentSupportTicketMessage(ticketId, body),
    onSuccess: () => {
      setReplyText('');
      setReplyError('');
      void queryClient.invalidateQueries({
        queryKey: ['agent-support-ticket-messages', ticketId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['agent-support-ticket', ticketId],
      });
    },
    onError: (err) => {
      setReplyError(describeSupportError(err));
    },
  });

  const isRefreshing = ticketQuery.isRefetching || messagesQuery.isRefetching;

  const handleRefresh = () => {
    void ticketQuery.refetch();
    void messagesQuery.refetch();
  };

  const handleSendReply = () => {
    setReplyError('');
    const trimmed = replyText.trim();
    if (!trimmed) {
      setReplyError('Enter a message to reply.');
      return;
    }
    if (trimmed.length > 4000) {
      setReplyError('Message cannot exceed 4000 characters.');
      return;
    }
    replyMutation.mutate(trimmed);
  };

  const ticket = ticketQuery.data;
  const messages = messagesQuery.data ?? [];

  if (ticketQuery.isLoading) {
    return <LoadingState message="Loading ticket details…" testID="support-detail-loading" />;
  }

  if (ticketQuery.isError || !ticket) {
    return (
      <ErrorState
        title="Could Not Load Ticket"
        message={describeSupportError(ticketQuery.error)}
        onRetry={handleRefresh}
        retryLabel="Retry"
      />
    );
  }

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

  const renderHeader = () => (
    <View style={styles.headerBlock}>
      <Card style={styles.card} testID="support-detail-header-card">
        <View style={styles.topRow}>
          <Text style={styles.referenceText} testID="support-detail-reference">
            {ticket.reference}
          </Text>
          {renderStatusBadge(ticket.status)}
        </View>

        <Text style={styles.subjectText} testID="support-detail-subject">
          {ticket.subject}
        </Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Category:</Text>
          <Text style={styles.metaValue}>{formatCategory(ticket.category)}</Text>
          <Text style={styles.metaLabel}>Priority:</Text>
          <Text style={styles.metaValue}>{formatPriority(ticket.priority)}</Text>
        </View>

        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Created:</Text>
          <Text style={styles.metaValue}>{formatDate(ticket.createdAt)}</Text>
        </View>

        {ticket.relatedTransferId && (
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Transfer ID:</Text>
            <Text style={styles.metaValue}>{ticket.relatedTransferId}</Text>
          </View>
        )}

        {ticket.fundingRequestId && (
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Funding ID:</Text>
            <Text style={styles.metaValue}>{ticket.fundingRequestId}</Text>
          </View>
        )}
      </Card>

      <Card style={styles.card} testID="support-detail-desc-card">
        <Text style={styles.sectionSubtitle}>Description</Text>
        <Text style={styles.descriptionBody} testID="support-detail-description">
          {ticket.description}
        </Text>
      </Card>

      <Text style={styles.conversationTitle} accessibilityRole="header">Conversation</Text>
    </View>
  );

  const renderMessageItem = ({ item }: { item: AgentSupportTicketMessage }) => {
    const isAgent = item.authorType === 'AGENT';
    return (
      <View
        style={[styles.messageBubble, isAgent ? styles.messageAgent : styles.messageSupport]}
        testID={`support-message-${item.id}`}
      >
        <View style={styles.messageHeader}>
          <Text style={[styles.messageAuthor, isAgent ? styles.authorAgent : styles.authorSupport]}>
            {isAgent ? 'You' : 'Support Team'}
          </Text>
          <Text style={styles.messageDate}>{formatDate(item.createdAt)}</Text>
        </View>
        <Text style={styles.messageBody}>{item.body}</Text>
      </View>
    );
  };

  const renderEmptyMessages = () => {
    if (messagesQuery.isLoading) {
      return <Text style={styles.muted}>Loading messages…</Text>;
    }
    if (messagesQuery.isError) {
      return (
        <Card style={styles.emptyMessagesCard} testID="support-messages-error">
          <Text style={styles.muted}>
            Could not load messages. {describeSupportError(messagesQuery.error)}
          </Text>
          <Button
            label="Retry messages"
            variant="outline"
            size="small"
            onPress={() => void messagesQuery.refetch()}
            testID="support-messages-retry"
          />
        </Card>
      );
    }
    return (
      <Card style={styles.emptyMessagesCard}>
        <Text style={styles.muted}>
          No additional messages yet. Send a message below to provide updates or ask questions.
        </Text>
      </Card>
    );
  };

  const renderFooter = () => (
    <View style={styles.footerBlock}>
      {ticket.status === 'CLOSED' ? (
        <Card style={styles.closedCard}>
          <Text style={styles.closedText}>
            This case is closed. If you need further help, please report a new problem.
          </Text>
          <Button
            label="Report a problem"
            variant="outline"
            size="small"
            onPress={() => navigation.navigate('CreateSupportTicket')}
            testID="support-closed-new-request"
          />
        </Card>
      ) : (
        <Card style={styles.replyCard}>
          <Input
            accessibilityLabel="Reply to Support"
            label="Reply to Support"
            placeholder="Type your message here..."
            value={replyText}
            multiline
            numberOfLines={3}
            maxLength={4000}
            style={styles.replyInput}
            testID="support-reply-input"
            error={replyError || undefined}
            helperText="Do not include your PIN or password."
            onChangeText={(text) => {
              setReplyText(text);
              setReplyError('');
            }}
          />

          {!!replyError && (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={styles.errorText}
              testID="support-reply-error"
            >
              Check your reply before sending.
            </Text>
          )}

          <Button
            loading={replyMutation.isPending}
            accessibilityLabel="Send Reply"
            label={replyMutation.isPending ? 'Sending…' : 'Send Reply'}
            onPress={handleSendReply}
            testID="support-reply-button"
            style={styles.sendButton}
          />
        </Card>
      )}
    </View>
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <FlatList
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={renderMessageItem}
        ListHeaderComponent={renderHeader()}
        ListFooterComponent={renderFooter()}
        ListEmptyComponent={renderEmptyMessages()}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
        testID="support-detail-view"
      />
    </KeyboardAvoidingView>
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

function formatPriority(priority: string): string {
  return priority.charAt(0) + priority.slice(1).toLowerCase();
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
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    backgroundColor: brand.surface.page,
    gap: theme.spacing.md,
  },
  headerBlock: {
    gap: theme.spacing.md,
    marginBottom: theme.spacing.xs,
  },
  footerBlock: {
    marginTop: theme.spacing.sm,
  },
  card: {
    gap: theme.spacing.xs,
    backgroundColor: brand.surface.page,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
  },
  referenceText: {
    flexShrink: 1,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.green.dark,
  },
  subjectText: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
    marginBottom: theme.spacing.xs,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  metaLabel: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
  },
  metaValue: {
    flexShrink: 1,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    marginRight: theme.spacing.sm,
  },
  sectionSubtitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
    marginBottom: theme.spacing.xs,
  },
  descriptionBody: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 20,
  },
  conversationTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
    marginTop: theme.spacing.xs,
    paddingHorizontal: theme.spacing.xs,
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
  messageBubble: {
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  messageAgent: {
    backgroundColor: brand.wash.mint,
    marginLeft: theme.spacing.lg,
    borderBottomRightRadius: 2,
  },
  messageSupport: {
    backgroundColor: brand.wash.cream,
    marginRight: theme.spacing.lg,
    borderBottomLeftRadius: 2,
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
  },
  messageHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  messageAuthor: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
  },
  authorAgent: {
    color: brand.green.dark,
  },
  authorSupport: {
    color: brand.ink.strong,
  },
  messageDate: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: 10,
    color: brand.ink.muted,
  },
  messageBody: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 18,
  },
  emptyMessagesCard: {
    padding: theme.spacing.md,
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: brand.surface.page,
  },
  muted: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
  },
  replyCard: {
    gap: theme.spacing.xs,
    backgroundColor: brand.surface.page,
  },
  replyInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  sendButton: {
    marginTop: theme.spacing.xs,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  closedCard: {
    backgroundColor: theme.colors.neutral.lightGray,
    padding: theme.spacing.md,
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  closedText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
    lineHeight: 18,
  },
});
