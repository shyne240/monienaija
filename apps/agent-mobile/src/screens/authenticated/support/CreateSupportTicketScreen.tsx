import React, { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import {
  createAgentSupportTicket,
  describeSupportError,
  type AgentSupportTicket,
  type CreateAgentSupportTicketInput,
  type SupportTicketCategory,
  type SupportTicketPriority,
} from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';

const CATEGORIES: Array<{ key: SupportTicketCategory; label: string }> = [
  { key: 'CASH_IN', label: 'Cash→Wallet' },
  { key: 'CASH_OUT', label: 'Wallet→Cash' },
  { key: 'CASH_TO_CASH', label: 'Cash→Cash' },
  { key: 'PIN', label: 'Transaction PIN' },
  { key: 'TERMINAL', label: 'Terminal / POS' },
  { key: 'AGENT_FUNDING', label: 'Agent Funding' },
  { key: 'OUTLET', label: 'Outlet' },
  { key: 'AUTHENTICATION', label: 'Login & Access' },
  { key: 'OTHER', label: 'Other Issue' },
];

const PRIORITIES: Array<{ key: SupportTicketPriority; label: string }> = [
  { key: 'LOW', label: 'Low' },
  { key: 'MEDIUM', label: 'Medium' },
  { key: 'HIGH', label: 'High' },
  { key: 'CRITICAL', label: 'Critical' },
];

/**
 * Agent Create Support Request Screen (V1-AGENT-MOBILE-11).
 *
 * Implements ticket creation conforming to POST /agents/me/support/tickets.
 * Enforces client-side validation, generates idempotency keys, and provides safe error feedback.
 */
export const CreateSupportTicketScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CreateSupportTicket'>>();
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();

  const [category, setCategory] = useState<SupportTicketCategory>(
    route.params?.prefillCategory ?? 'CASH_IN',
  );
  const [priority, setPriority] = useState<SupportTicketPriority>('MEDIUM');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState(route.params?.prefillDescription ?? '');
  const [relatedTransferId, setRelatedTransferId] = useState(route.params?.relatedTransferId ?? '');
  const [subjectError, setSubjectError] = useState('');
  const [descriptionError, setDescriptionError] = useState('');
  const [createdTicket, setCreatedTicket] = useState<AgentSupportTicket | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const idempotencyFingerprintRef = useRef<string>('');
  const categoryRefs = useRef<Array<{ focus?: () => void } | null>>([]);
  const priorityRefs = useRef<Array<{ focus?: () => void } | null>>([]);

  /**
   * WAI-ARIA radio-group keyboard pattern (web): Tab lands on the checked radio
   * (roving tabIndex below), Arrow keys move focus AND selection together
   * (wrapping), Home/End jump to first/last, and Space selects the focused
   * radio. React Native Web's Pressable only activates Space for button-like
   * roles, so a role="radio" chip needs this handler explicitly. Enter still
   * activates through Pressable's own press handling. On native there is no
   * keyDown event, so this is inert there.
   */
  const radioKeyDown =
    (
      count: number,
      index: number,
      selectAt: (nextIndex: number) => void,
      refs: typeof categoryRefs,
    ) =>
    (event: unknown) => {
      const e = event as {
        key?: string;
        nativeEvent?: { key?: string };
        preventDefault?: () => void;
      };
      const key = e.key ?? e.nativeEvent?.key;
      if (!key) return;
      let nextIndex: number | null = null;
      if (key === ' ' || key === 'Spacebar') nextIndex = index;
      else if (key === 'ArrowRight' || key === 'ArrowDown') nextIndex = (index + 1) % count;
      else if (key === 'ArrowLeft' || key === 'ArrowUp') nextIndex = (index - 1 + count) % count;
      else if (key === 'Home') nextIndex = 0;
      else if (key === 'End') nextIndex = count - 1;
      if (nextIndex === null) return;
      e.preventDefault?.();
      selectAt(nextIndex);
      if (nextIndex !== index) refs.current[nextIndex]?.focus?.();
    };

  const selectCategoryAt = (index: number) => {
    setCategory(CATEGORIES[index].key);
    createMutation.reset();
  };
  const selectPriorityAt = (index: number) => {
    setPriority(PRIORITIES[index].key);
    createMutation.reset();
  };

  const createMutation = useMutation<AgentSupportTicket, unknown, CreateAgentSupportTicketInput>({
    mutationFn: (input) => createAgentSupportTicket(input),
    onSuccess: (data) => {
      idempotencyKeyRef.current = null;
      setCreatedTicket(data);
      void queryClient.invalidateQueries({ queryKey: ['agent-support-tickets', agentId] });
    },
  });

  const handleSubmit = () => {
    if (createMutation.isPending) return;

    const trimmedSubject = subject.trim();
    const trimmedDesc = description.trim();

    // Validate both fields together so an empty form shows every problem at once,
    // beside the field that needs fixing, instead of one error at a time.
    const nextSubjectError =
      trimmedSubject.length < 3
        ? 'Subject must be at least 3 characters.'
        : trimmedSubject.length > 200
          ? 'Subject must be at most 200 characters.'
          : '';
    const nextDescriptionError =
      trimmedDesc.length < 3
        ? 'Description must be at least 3 characters.'
        : trimmedDesc.length > 4000
          ? 'Description must be at most 4000 characters.'
          : '';
    setSubjectError(nextSubjectError);
    setDescriptionError(nextDescriptionError);
    if (nextSubjectError || nextDescriptionError) return;

    const fingerprint = JSON.stringify([
      category,
      priority,
      trimmedSubject,
      trimmedDesc,
      relatedTransferId.trim(),
      route.params?.fundingRequestId ?? '',
    ]);
    if (!idempotencyKeyRef.current || idempotencyFingerprintRef.current !== fingerprint) {
      idempotencyKeyRef.current = `sup-ticket-${agentId || 'agent'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      idempotencyFingerprintRef.current = fingerprint;
    }

    const payload: CreateAgentSupportTicketInput = {
      subject: trimmedSubject,
      category,
      description: trimmedDesc,
      priority,
      idempotencyKey: idempotencyKeyRef.current,
    };

    if (relatedTransferId.trim()) {
      payload.relatedTransferId = relatedTransferId.trim();
    }
    if (route.params?.fundingRequestId) {
      payload.fundingRequestId = route.params.fundingRequestId;
    }

    createMutation.mutate(payload);
  };

  const errorMessage =
    subjectError || descriptionError
      ? 'Check the highlighted fields and try again.'
      : createMutation.isError
        ? describeSupportError(createMutation.error)
        : '';

  if (createdTicket) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Card style={styles.successCard} testID="support-success-card">
          <Text style={styles.checkMark}>✓</Text>
          <Text style={styles.successTitle} testID="support-success-title" accessibilityRole="header" accessibilityLiveRegion="polite">
            Request submitted
          </Text>
          <Text style={styles.successReference} testID="support-success-reference">
            Reference: {createdTicket.reference}
          </Text>
          <Text style={styles.successMessage}>
            Your request has been routed to our operations support team. You will be able to follow
            up and receive updates directly in the app.
          </Text>

          <View style={styles.successActions}>
            <Button
              label="View case"
              onPress={() => {
                navigation.replace('SupportTicketDetail', { ticketId: createdTicket.id });
              }}
              testID="support-view-ticket-button"
            />
            <Button
              label="Back to My cases"
              variant="outline"
              onPress={() => navigation.navigate('Support')}
              testID="support-back-to-list-button"
            />
          </View>
        </Card>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.helper}>
          Describe the issue you are experiencing. Our support team will investigate and reply
          promptly.
        </Text>

        <Card style={styles.card}>
          {/* Category Selector — radio group with roving tabIndex and
              Space/arrow/Home/End handling (see radioKeyDown above). */}
          <Text style={styles.fieldLabel}>Category</Text>
          <View
            style={styles.chipGrid}
            testID="category-selector"
            accessibilityRole="radiogroup"
            accessibilityLabel="Category"
          >
            {CATEGORIES.map((cat, index) => {
              const selected = category === cat.key;
              return (
                <Pressable
                  key={cat.key}
                  ref={(node) => {
                    categoryRefs.current[index] = node as { focus?: () => void } | null;
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={cat.label}
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  tabIndex={Platform.OS === 'web' ? (selected ? 0 : -1) : undefined}
                  {...({
                    onKeyDown: radioKeyDown(
                      CATEGORIES.length,
                      index,
                      selectCategoryAt,
                      categoryRefs,
                    ),
                  } as Record<string, unknown>)}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => selectCategoryAt(index)}
                  testID={`category-chip-${cat.key}`}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                    {cat.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Priority Selector */}
          <Text style={styles.fieldLabel}>Priority</Text>
          <View
            style={styles.priorityRow}
            testID="priority-selector"
            accessibilityRole="radiogroup"
            accessibilityLabel="Priority"
          >
            {PRIORITIES.map((p, index) => {
              const selected = priority === p.key;
              return (
                <Pressable
                  key={p.key}
                  ref={(node) => {
                    priorityRefs.current[index] = node as { focus?: () => void } | null;
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={p.label}
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  tabIndex={Platform.OS === 'web' ? (selected ? 0 : -1) : undefined}
                  {...({
                    onKeyDown: radioKeyDown(
                      PRIORITIES.length,
                      index,
                      selectPriorityAt,
                      priorityRefs,
                    ),
                  } as Record<string, unknown>)}
                  style={[styles.priorityChip, selected && styles.priorityChipSelected]}
                  onPress={() => selectPriorityAt(index)}
                  testID={`priority-chip-${p.key}`}
                >
                  <Text style={[styles.priorityText, selected && styles.priorityTextSelected]}>
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Subject */}
          <Input
            accessibilityLabel="Subject"
            label="Subject"
            placeholder="e.g. Cash-out not received"
            value={subject}
            maxLength={200}
            testID="support-input-subject"
            error={subjectError || undefined}
            helperText={`${subject.length}/200`}
            returnKeyType="next"
            onChangeText={(text) => {
              setSubject(text);
              setSubjectError('');
              createMutation.reset();
            }}
          />

          {/* Description */}
          <Input
            accessibilityLabel="Description"
            label="Description"
            placeholder="Tell us what happened, including any reference numbers."
            value={description}
            multiline
            numberOfLines={4}
            maxLength={4000}
            style={styles.textArea}
            testID="support-input-description"
            error={descriptionError || undefined}
            helperText={`${description.length}/4000 · Do not include your PIN or password.`}
            onChangeText={(text) => {
              setDescription(text);
              setDescriptionError('');
              createMutation.reset();
            }}
          />

          {/* Optional Related Transfer ID */}
          <Input
            accessibilityLabel="Related Transfer ID (Optional)"
            label="Related Transfer ID (Optional)"
            placeholder="e.g. transfer UUID if applicable"
            value={relatedTransferId}
            testID="support-input-transfer-id"
            helperText="Only if this case is about a specific transfer."
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onChangeText={(text) => {
              setRelatedTransferId(text);
              createMutation.reset();
            }}
          />

          {!!errorMessage && (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={styles.errorText}
              testID="support-form-error"
            >
              {errorMessage}
            </Text>
          )}

          <Button
            loading={createMutation.isPending}
            accessibilityLabel="Send request"
            label={createMutation.isPending ? 'Submitting…' : 'Send request'}
            onPress={handleSubmit}
            testID="support-submit-button"
            style={styles.submitButton}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    backgroundColor: brand.surface.page,
    gap: theme.spacing.md,
  },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  card: {
    gap: theme.spacing.sm,
    backgroundColor: brand.surface.page,
  },
  fieldLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    marginTop: theme.spacing.xs,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
    backgroundColor: brand.surface.page,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  chipSelected: {
    borderColor: brand.green.main,
    backgroundColor: brand.green.main,
  },
  chipText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.body,
  },
  chipTextSelected: {
    color: theme.colors.neutral.white,
    fontWeight: theme.typography.weights.semibold,
  },
  priorityRow: {
    flexDirection: 'row',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  priorityChip: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.xs,
    backgroundColor: brand.surface.page,
  },
  priorityChipSelected: {
    borderColor: brand.green.main,
    backgroundColor: brand.green.main,
  },
  priorityText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
  },
  priorityTextSelected: {
    color: theme.colors.neutral.white,
    fontWeight: theme.typography.weights.bold,
  },
  textArea: {
    minHeight: 100,
    textAlignVertical: 'top',
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    marginVertical: theme.spacing.xs,
  },
  submitButton: {
    marginTop: theme.spacing.xs,
  },
  successCard: {
    alignItems: 'center',
    backgroundColor: brand.wash.mint,
    borderColor: brand.green.hairline,
    paddingVertical: theme.spacing.xl,
    gap: theme.spacing.sm,
  },
  checkMark: {
    fontSize: 48,
    color: brand.green.main,
    marginBottom: theme.spacing.xs,
  },
  successTitle: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
  },
  successReference: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.green.dark,
  },
  successMessage: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
    lineHeight: 20,
    marginHorizontal: theme.spacing.md,
  },
  successActions: {
    width: '100%',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
});
