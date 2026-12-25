import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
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

// Presentation labels only; submitted values remain the backend categories.
// "Transfer issue" matches approved v8 p21.
const CATEGORY_LABELS: Record<Category, string> = {
  TRANSFER: 'Transfer issue',
  WALLET: 'Wallet',
  PIN: 'PIN',
  AUTHENTICATION: 'Authentication',
  PROFILE: 'Profile',
  CASH_IN: 'Cash in',
  CASH_OUT: 'Cash out',
  CASH_TO_CASH: 'Cash to cash',
  FUNDING: 'Funding',
  OTHER: 'Other',
};

// Verified real maximum: mobile validation/maxLength and backend
// CreateSupportTicketDto @MaxLength(4000) on description. Approved p21's
// illustrative 90/500 is not imposed, as it would falsely restrict cases.
const DESCRIPTION_MAX_LENGTH = 4000;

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
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [error, setError] = useState('');
  const [subjectError, setSubjectError] = useState('');
  const [descriptionError, setDescriptionError] = useState('');
  const subjectRef = useRef<TextInput>(null);
  const descriptionRef = useRef<TextInput>(null);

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
    // Validate every field, show each error beside its field, and move focus
    // to the first invalid field (Subject before Description, in screen order).
    const nextSubjectError =
      subject.trim().length < 3
        ? 'Subject must be at least 3 characters.'
        : subject.trim().length > 200
          ? 'Subject cannot exceed 200 characters.'
          : '';
    const nextDescriptionError =
      description.trim().length < 3
        ? 'Please describe your issue (at least 3 characters).'
        : description.trim().length > DESCRIPTION_MAX_LENGTH
          ? `Description cannot exceed ${DESCRIPTION_MAX_LENGTH} characters.`
          : '';
    setSubjectError(nextSubjectError);
    setDescriptionError(nextDescriptionError);
    if (nextSubjectError) {
      subjectRef.current?.focus();
      return;
    }
    if (nextDescriptionError) {
      descriptionRef.current?.focus();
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
        "Your case wasn't saved. Your message is still here. Try submitting it again." +
          (err instanceof ApiError && err.message ? ` (${err.message})` : ''),
      );
      // A genuinely failed attempt should still be retryable under the same key (safe
      // replay); only move to a fresh key once the user successfully leaves this screen.
    } finally {
      setIsLoading(false);
    }
  };

  // A linked transfer is shown only when a real relatedTransferId was supplied
  // by the originating screen; a funding link is labelled as funding, never
  // presented as a transfer, and neither shows invented amounts/references.
  const hasLinkedTransfer = !!params?.relatedTransferId;
  const hasLinkedFunding = !hasLinkedTransfer && !!params?.fundingRequestId;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        testID="support-create-scroll"
      >
        <View style={styles.header}>
          <Text style={styles.title}>Report a problem</Text>
          <Text style={styles.subtitle}>
            Tell us what went wrong. We cannot make any wallet or transfer changes from this form —
            a support agent will review your ticket separately.
          </Text>
        </View>

        {(hasLinkedTransfer || hasLinkedFunding) && (
          <View style={styles.contextBanner} testID="support-transaction-context-banner">
            <View style={styles.contextHead}>
              <View style={styles.contextIcon}>
                <Feather
                  name={hasLinkedTransfer ? 'repeat' : 'link'}
                  size={18}
                  color={theme.colors.board.green}
                />
              </View>
              <Text style={styles.contextTitle}>
                {hasLinkedTransfer ? 'Linked transfer' : 'Linked funding'}
              </Text>
            </View>
            <Text style={styles.contextText}>
              This ticket will be linked to the {hasLinkedTransfer ? 'transfer' : 'funding'} you
              selected, so Support can look it up without you needing to share any extra reference.
            </Text>
          </View>
        )}

        <View style={styles.form}>
          <Input
            ref={subjectRef}
            label="Subject (required)"
            accessibilityLabel="Subject, required"
            placeholder="Brief summary of the issue"
            value={subject}
            maxLength={200}
            error={subjectError || undefined}
            testID="support-subject-input"
            onChangeText={(text) => {
              setSubject(text);
              if (subjectError) setSubjectError('');
            }}
          />

          <Text style={styles.label}>Category</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Category: ${CATEGORY_LABELS[category]}`}
            accessibilityState={{ expanded: categoryOpen }}
            testID={`support-category-${category}`}
            style={styles.categorySelector}
            onPress={() => setCategoryOpen((open) => !open)}
          >
            <Text style={styles.categoryText}>{CATEGORY_LABELS[category]}</Text>
            <Feather
              name={categoryOpen ? 'chevron-up' : 'chevron-down'}
              size={20}
              color={theme.colors.neutral.slate}
            />
          </TouchableOpacity>
          {categoryOpen ? (
            <View style={styles.categoryList}>
              {CATEGORIES.filter((cat) => cat !== category).map((cat) => (
                <TouchableOpacity
                  key={cat}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: false }}
                  testID={`support-category-${cat}`}
                  style={styles.categoryOption}
                  onPress={() => {
                    setCategory(cat);
                    setCategoryOpen(false);
                  }}
                >
                  <Text style={styles.categoryText}>{CATEGORY_LABELS[cat]}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          <Input
            ref={descriptionRef}
            multiline
            numberOfLines={5}
            style={styles.textArea}
            label="Description (required)"
            accessibilityLabel="Description, required"
            placeholder="Describe what happened, including dates/amounts if relevant"
            value={description}
            maxLength={DESCRIPTION_MAX_LENGTH}
            error={descriptionError || undefined}
            testID="support-description-input"
            onChangeText={(text) => {
              setDescription(text);
              if (descriptionError) setDescriptionError('');
            }}
          />

          <Text
            style={styles.counter}
            testID="support-description-counter"
            accessibilityLabel={`${description.length} of ${DESCRIPTION_MAX_LENGTH} characters used`}
          >
            {description.length}/{DESCRIPTION_MAX_LENGTH}
          </Text>

          {!!error && (
            <View
              style={styles.errorBanner}
              accessibilityRole="alert"
              testID="support-submit-error"
            >
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <Button
            loading={isLoading}
            label={error ? 'Try again' : 'Submit'}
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
    marginBottom: theme.spacing.md,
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
    gap: theme.spacing.sm,
  },
  contextIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.board.mintStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counter: {
    alignSelf: 'flex-end',
    marginTop: -theme.spacing.sm,
    marginBottom: theme.spacing.md,
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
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
  categorySelector: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    paddingHorizontal: theme.spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.md,
  },
  categoryList: {
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    marginBottom: theme.spacing.md,
  },
  categoryOption: {
    minHeight: 44,
    paddingHorizontal: theme.spacing.md,
    justifyContent: 'center',
  },
  categoryText: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.sm,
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
