import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Feather } from '@expo/vector-icons';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { ApiClient, ApiError } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'CreateSupportTicket'>;
type ScreenRouteProp = RouteProp<RootStackParamList, 'CreateSupportTicket'>;

const CATEGORIES = [
  'TRANSFER',
  'WALLET',
  'PIN',
  'AUTHENTICATION',
  'PROFILE',
  'CASH_IN',
  'CASH_OUT',
  'CASH_TO_CASH',
  'FUNDING',
  'OTHER',
] as const;

type Category = (typeof CATEGORIES)[number];

function isKnownCategory(value: unknown): value is Category {
  return typeof value === 'string' && (CATEGORIES as readonly string[]).includes(value);
}

/**
 * V1-CUSTOMER-02 / V1-CUSTOMER-09 — Create a support ticket against the real,
 * authenticated `POST /customers/me/support/tickets` route. No financial
 * action (wallet mutation, transfer, PIN change) is reachable from this
 * screen or its backend route — support stays architecturally separate from
 * the financial control plane. No SLA/response-time promise is made anywhere
 * in this UI because none exists in the backend.
 *
 * V1-CUSTOMER-09 adds optional prefill via navigation params so that other
 * screens (the locked-PIN screen, the transaction history screen) can hand
 * the customer a head start — a preselected category and/or a reference to
 * "this transaction" — without the customer ever having to type an internal
 * identifier. Everything prefilled remains fully editable, and a
 * `relatedTransferId`/`fundingRequestId` is only ever sent if it was handed
 * to this screen by another screen in THIS customer's own authenticated
 * session (e.g. their own transaction list) — the backend independently
 * re-verifies that any such id actually exists and still re-derives
 * ownership from the session, never from this screen.
 */
export const CreateSupportTicketScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<ScreenRouteProp>();
  const params = route.params;

  const [subject, setSubject] = useState(params?.subject ?? '');
  const [category, setCategory] = useState<Category>(
    isKnownCategory(params?.category) ? params.category : 'OTHER',
  );
  const [description, setDescription] = useState(params?.description ?? '');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Idempotency key, fresh per submission attempt session (regenerated after any
  // non-retryable outcome) so a double-tap or a network retry of THIS submit never
  // creates two tickets, but a deliberate new submission always can.
  const [idempotencyKey, setIdempotencyKey] = useState('');

  useEffect(() => {
    generateNewIdempotencyKey();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const generateNewIdempotencyKey = () => {
    const key = `support-ticket-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    setIdempotencyKey(key);
  };

  const handleSubmit = async () => {
    setError('');
    if (subject.trim().length < 3) {
      setError('Subject must be at least 3 characters.');
      return;
    }
    if (description.trim().length < 3) {
      setError('Please describe your issue (at least 3 characters).');
      return;
    }

    setIsLoading(true);
    try {
      await ApiClient.post(
        '/customers/me/support/tickets',
        {
          subject: subject.trim(),
          category,
          description: description.trim(),
          ...(params?.relatedTransferId ? { relatedTransferId: params.relatedTransferId } : {}),
          ...(params?.fundingRequestId ? { fundingRequestId: params.fundingRequestId } : {}),
        },
        { idempotencyKey },
      );
      navigation.goBack();
    } catch (err: any) {
      setError(
        err instanceof ApiError
          ? err.message || 'Failed to submit ticket.'
          : 'Failed to submit ticket.',
      );
      // A genuinely failed attempt should still be retryable under the same key (safe
      // replay); only move to a fresh key once the user successfully leaves this screen.
    } finally {
      setIsLoading(false);
    }
  };

  const hasTransactionContext = !!(params?.relatedTransferId || params?.fundingRequestId);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <Text style={styles.title}>Report a problem</Text>
          <Text style={styles.subtitle}>
            Tell us what went wrong. We cannot make any wallet or transfer changes from this form —
            a support agent will review your ticket separately.
          </Text>
        </View>

        {hasTransactionContext && (
          <View style={styles.contextBanner} testID="support-transaction-context-banner">
            <View style={styles.contextHead}>
              <Feather name="link" size={16} color={theme.colors.board.green} />
              <Text style={styles.contextTitle}>Linked transfer</Text>
            </View>
            <Text style={styles.contextText}>
              This ticket will be linked to the transaction you selected, so Support can look it up
              without you needing to share any extra reference.
            </Text>
          </View>
        )}

        {!!error && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        <View style={styles.form}>
          <Input
            label="Subject"
            placeholder="Brief summary of the issue"
            value={subject}
            onChangeText={setSubject}
          />

          <Text style={styles.label}>Category</Text>
          <View style={styles.chipRow}>
            {CATEGORIES.map((cat) => (
              <Button
                key={cat}
                label={cat.replace(/_/g, ' ')}
                size="small"
                style={styles.chip}
                variant={category === cat ? 'primary' : 'outline'}
                onPress={() => setCategory(cat)}
                testID={`support-category-${cat}`}
              />
            ))}
          </View>

          <Input
            multiline
            numberOfLines={5}
            style={styles.textArea}
            label="Description"
            placeholder="Describe what happened, including dates/amounts if relevant"
            value={description}
            onChangeText={setDescription}
          />

          <Button
            loading={isLoading}
            label="Submit"
            style={styles.button}
            onPress={handleSubmit}
            testID="support-submit-button"
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.neutral.white,
  },
  scrollContent: {
    flexGrow: 1,
    padding: theme.spacing.xl,
  },
  header: {
    marginBottom: theme.spacing.xl,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.sm,
  },
  subtitle: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
  },
  contextBanner: {
    backgroundColor: theme.colors.board.mint,
    padding: theme.spacing.md,
    borderRadius: 12,
    marginBottom: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  contextHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  contextTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  contextText: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.greenDeep,
    lineHeight: 18,
  },
  form: {
    width: '100%',
  },
  label: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.neutral.charcoal,
    marginBottom: theme.spacing.xs,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.md,
  },
  chip: {
    marginBottom: theme.spacing.xs,
  },
  textArea: {
    minHeight: 100,
    textAlignVertical: 'top',
  },
  button: {
    marginTop: theme.spacing.md,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 8,
    marginBottom: theme.spacing.lg,
    borderWidth: 1,
    borderColor: theme.colors.feedback.error,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
});
