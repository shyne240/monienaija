import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { RouteProp, useFocusEffect, useRoute } from '@react-navigation/native';

import { Feather } from '@expo/vector-icons';

import { theme } from '../../theme';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { ApiClient, ApiError } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';

interface SupportTicket {
  id: string;
  reference: string;
  subject: string;
  category: string;
  description: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  priority: string;
  fundingRequestId: string | null;
  relatedTransferId: string | null;
  createdAt: string;
}

interface SupportTicketMessage {
  id: string;
  authorType: string;
  body: string;
  createdAt: string;
}

/**
 * V1-CUSTOMER-09 — Support ticket detail and reply.
 *
 * Reads/replies via the real, authenticated, ownership-scoped
 *   GET  /customers/me/support/tickets/:id
 *   GET  /customers/me/support/tickets/:id/messages
 *   POST /customers/me/support/tickets/:id/messages  (Idempotency-Key header)
 *
 * The backend already enforces that a customer can only ever see/reply to
 * their own ticket (any other ticket id 404s), that internal/staff-only
 * notes are filtered out before they ever reach this screen, and that a
 * closed or resolved ticket rejects new customer replies — this screen
 * reflects that server-decided state rather than re-implementing it.
 */
export const SupportTicketDetailScreen: React.FC = () => {
  const route = useRoute<RouteProp<RootStackParamList, 'SupportTicketDetail'>>();
  const { ticketId } = route.params;

  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportTicketMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [replyText, setReplyText] = useState('');
  const [replyError, setReplyError] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [replyIdempotencyKey, setReplyIdempotencyKey] = useState('');
  // Approved p22 shows an "Add follow-up" action first; the existing reply
  // editor is revealed behind it, only where the case allows replies.
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const listRef = useRef<FlatList>(null);
  useEffect(() => {
    // The reply box is the last thing in the list; keep it above the keyboard.
    const shown = Keyboard.addListener('keyboardDidShow', () =>
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 120),
    );
    return () => shown?.remove?.();
  }, []);
  const replyRef = useRef<TextInput>(null);

  const generateReplyKey = () => {
    const key = `support-reply-${ticketId}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    setReplyIdempotencyKey(key);
  };

  useEffect(() => {
    setFollowUpOpen(false);
    setReplyText('');
    setReplyError('');
    generateReplyKey();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  const load = useCallback(async () => {
    try {
      setLoadError('');
      const [ticketRes, messagesRes] = await Promise.all([
        ApiClient.get<SupportTicket>(`/customers/me/support/tickets/${ticketId}`),
        ApiClient.get<SupportTicketMessage[]>(`/customers/me/support/tickets/${ticketId}/messages`),
      ]);
      setTicket(ticketRes);
      setMessages(sortMessagesChronologically(messagesRes || []));
    } catch (err: any) {
      setLoadError(
        err instanceof ApiError
          ? err.message || 'Failed to load this ticket.'
          : 'Failed to load this ticket.',
      );
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, [ticketId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const handleRefresh = () => {
    setRefreshing(true);
    load();
  };

  const handleSendReply = async () => {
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
    setIsSending(true);
    try {
      await ApiClient.post(
        `/customers/me/support/tickets/${ticketId}/messages`,
        { body: trimmed },
        { idempotencyKey: replyIdempotencyKey },
      );
      setReplyText('');
      setFollowUpOpen(false);
      generateReplyKey();
      await load();
    } catch (err: any) {
      setReplyError(
        err instanceof ApiError
          ? err.message || 'Failed to send your reply.'
          : 'Failed to send your reply.',
      );
    } finally {
      setIsSending(false);
    }
  };

  if (isLoading) {
    return <LoadingState message="Loading ticket..." />;
  }

  if (loadError || !ticket) {
    return (
      <ErrorState
        title="Could Not Load Ticket"
        message={loadError || 'This ticket could not be found.'}
        onRetry={load}
      />
    );
  }

  const canReply = ticket.status !== 'CLOSED' && ticket.status !== 'RESOLVED';

  return (
    <View style={styles.flex}>
      <SafeAreaView style={styles.flex}>
        <FlatList
          ref={listRef}
          testID="support-detail-list"
          data={messages}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              colors={[theme.colors.primary.main]}
            />
          }
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              <Card variant="flat" style={styles.headerCard} testID="support-detail-header-card">
                <View style={styles.topRow}>
                  <View style={styles.summaryIcon}>
                    <Feather name="message-circle" size={20} color={theme.colors.board.green} />
                  </View>
                  <View style={styles.summaryCopy}>
                    <Text style={styles.reference}>{ticket.reference}</Text>
                    <Text
                      style={styles.subject}
                      testID="support-detail-subject"
                      accessibilityLabel={`Subject: ${ticket.subject}`}
                    >
                      {ticket.subject}
                    </Text>
                    <Text style={styles.meta}>{ticket.category.replace(/_/g, ' ')}</Text>
                  </View>
                  <Text
                    style={[styles.statusBadge, statusStyle(ticket.status)]}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    testID="support-detail-status-pill"
                  >
                    {ticket.status === 'IN_PROGRESS'
                      ? 'In progress'
                      : ticket.status === 'OPEN'
                        ? 'Open'
                        : ticket.status === 'RESOLVED'
                          ? 'Resolved'
                          : ticket.status === 'CLOSED'
                            ? 'Closed'
                            : 'Status unavailable'}
                  </Text>
                </View>
              </Card>

              <Card variant="flat" style={styles.card}>
                <Text style={styles.sectionTitle}>Description</Text>
                <Text style={styles.description} testID="support-detail-description">
                  {ticket.description}
                </Text>
              </Card>

              <Text style={styles.sectionTitle}>Conversation</Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const isCustomer = item.authorType === 'CUSTOMER';
            const isSupport = ['SUPPORT', 'SUPPORT_AGENT', 'OPERATOR', 'PRIVILEGED'].includes(
              item.authorType,
            );
            const isLast = index === messages.length - 1;
            return (
              <View style={styles.timelineRow} testID={`support-message-${item.id}`}>
                <View style={styles.timelineRail}>
                  <View
                    style={[
                      styles.avatar,
                      isCustomer
                        ? styles.avatarCustomer
                        : isSupport
                          ? styles.avatarSupport
                          : styles.avatarSystem,
                    ]}
                    testID={`support-message-avatar-${item.id}`}
                    accessible={false}
                  >
                    <Feather
                      name={isCustomer ? 'user' : isSupport ? 'headphones' : 'info'}
                      size={16}
                      color={
                        isCustomer
                          ? theme.colors.board.greenDeep
                          : isSupport
                            ? theme.colors.board.orange
                            : theme.colors.neutral.slate
                      }
                    />
                  </View>
                  {!isLast ? <View style={styles.railLine} /> : null}
                </View>
                <View style={styles.timelineCopy}>
                  <View style={styles.bubbleHead}>
                    <Text style={styles.bubbleAuthor} testID={`support-message-author-${item.id}`}>
                      {authorLabel(item.authorType)}
                    </Text>
                    <Text style={styles.bubbleTime} testID={`support-message-time-${item.id}`}>
                      {formatMessageTime(item.createdAt)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.bubble,
                      isCustomer
                        ? styles.bubbleCustomer
                        : isSupport
                          ? styles.bubbleSupport
                          : styles.bubbleSystem,
                    ]}
                  >
                    <Text style={styles.bubbleBody}>{item.body}</Text>
                  </View>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={
            <Card variant="flat" style={styles.card}>
              <Text style={styles.muted}>
                {canReply
                  ? 'No messages yet. Add a follow-up below if you need to add more detail.'
                  : 'No messages were added to this case.'}
              </Text>
            </Card>
          }
          ListFooterComponent={
            <View style={styles.footerBlock}>
              {canReply && !followUpOpen ? (
                <Button
                  label="Add follow-up"
                  variant="outline"
                  icon="plus-circle"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: false }}
                  onPress={() => {
                    setFollowUpOpen(true);
                    // Focus after the editor mounts.
                    setTimeout(() => replyRef.current?.focus(), 0);
                  }}
                  testID="support-add-followup-button"
                />
              ) : canReply ? (
                <Card variant="flat" style={styles.card}>
                  <Text style={styles.sectionTitle}>Reply</Text>
                  <Input
                    ref={replyRef}
                    accessibilityLabel="Reply"
                    placeholder="Type your message..."
                    value={replyText}
                    multiline
                    numberOfLines={3}
                    maxLength={4000}
                    style={styles.replyInput}
                    testID="support-reply-input"
                    onChangeText={(text) => {
                      setReplyText(text);
                      setReplyError('');
                    }}
                  />
                  <Text
                    style={styles.counter}
                    testID="support-reply-counter"
                    accessibilityLabel={`${replyText.length} of 4000 characters used`}
                  >
                    {replyText.length}/4000
                  </Text>
                  {!!replyError && (
                    <Text
                      style={styles.errorText}
                      accessibilityRole="alert"
                      testID="support-reply-error"
                    >
                      {replyError}
                    </Text>
                  )}
                  <Button
                    loading={isSending}
                    label="Send follow-up"
                    variant="outline"
                    onPress={handleSendReply}
                    style={styles.sendButton}
                    testID="support-reply-button"
                  />
                </Card>
              ) : (
                <Card variant="flat" style={styles.card} testID="support-detail-reply-closed">
                  <Text style={styles.muted}>
                    This ticket is {ticket.status.toLowerCase()}. If you need further help, please
                    create a new support ticket.
                  </Text>
                </Card>
              )}
            </View>
          }
        />
      </SafeAreaView>
    </View>
  );
};

/** Chronological order by the real createdAt field; unparseable dates go last, stable. */
function sortMessagesChronologically(messages: SupportTicketMessage[]): SupportTicketMessage[] {
  return messages
    .map((message, index) => ({
      message,
      index,
      time: Date.parse(message.createdAt),
    }))
    .sort((a, b) => {
      const aValid = Number.isFinite(a.time);
      const bValid = Number.isFinite(b.time);
      if (aValid && bValid && a.time !== b.time) return a.time - b.time;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ message }) => message);
}

/**
 * Author from the real authorType field only. Known support-side types map to
 * MonieNaija Support; anything else is shown as its own humanised type rather
 * than being mislabelled as Support.
 */
function authorLabel(authorType: string): string {
  switch (authorType) {
    case 'CUSTOMER':
      return 'You';
    case 'SUPPORT':
    case 'SUPPORT_AGENT':
    case 'OPERATOR':
    case 'PRIVILEGED':
      return 'MonieNaija Support';
    case 'AGENT':
      return 'Agent';
    case 'SERVICE':
      return 'System';
    default:
      return authorType
        ? authorType
            .toLowerCase()
            .replace(/_/g, ' ')
            .replace(/^./, (c) => c.toUpperCase())
        : 'Unknown author';
  }
}

function formatMessageTime(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' as const }),
    hour: '2-digit',
    minute: '2-digit',
  });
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
      return { color: theme.colors.primary.main };
  }
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.neutral.white },
  listContent: {
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xl,
  },
  headerBlock: {
    gap: theme.spacing.md,
    marginBottom: theme.spacing.sm,
  },
  footerBlock: {
    marginTop: theme.spacing.sm,
  },
  card: {
    marginBottom: theme.spacing.sm,
  },
  headerCard: {
    marginBottom: theme.spacing.sm,
    backgroundColor: theme.colors.board.mint,
    borderRadius: 14,
    padding: theme.spacing.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  summaryIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.board.mintStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryCopy: { flex: 1, flexShrink: 1 },
  reference: {
    flexShrink: 1,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  statusBadge: {
    flexShrink: 0,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    overflow: 'hidden',
    color: theme.colors.board.pillInk,
    backgroundColor: theme.colors.board.pill,
  },
  subject: {
    flexShrink: 1,
    lineHeight: 22,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xxs,
  },
  meta: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  sectionTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
  },
  description: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },
  timelineRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  timelineRail: {
    width: 36,
    alignItems: 'center',
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarCustomer: { backgroundColor: theme.colors.board.mintStrong },
  avatarSupport: { backgroundColor: theme.colors.board.peach },
  avatarSystem: { backgroundColor: theme.colors.neutral.lightGray },
  railLine: {
    flex: 1,
    width: 1,
    minHeight: theme.spacing.md,
    backgroundColor: theme.colors.board.hairline,
    marginVertical: theme.spacing.xxs,
  },
  timelineCopy: {
    flex: 1,
    flexShrink: 1,
    paddingBottom: theme.spacing.md,
  },
  bubble: {
    borderRadius: 12,
    padding: theme.spacing.md,
  },
  bubbleCustomer: {
    backgroundColor: theme.colors.board.mint,
  },
  bubbleSupport: {
    backgroundColor: theme.colors.board.tileWarm,
  },
  bubbleSystem: {
    backgroundColor: theme.colors.surface.mist,
  },
  counter: {
    alignSelf: 'flex-end',
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginBottom: theme.spacing.sm,
  },
  bubbleHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xxs,
  },
  bubbleAuthor: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  bubbleTime: {
    fontSize: 10,
    color: theme.colors.neutral.slate,
  },
  bubbleBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
  },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
  },
  replyInput: {
    minHeight: 80,
    textAlignVertical: 'top',
    marginBottom: theme.spacing.sm,
  },
  sendButton: {
    marginTop: theme.spacing.xs,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
    marginBottom: theme.spacing.xs,
  },
});
