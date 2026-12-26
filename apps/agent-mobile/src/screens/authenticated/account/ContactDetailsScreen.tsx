import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../../theme';
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { AgentContactCard } from '../AgentContactCard';
import { describeApiError, getAgentReceivingNumber } from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';

const { brand } = theme;

/**
 * A081 · Contact details — an approved design, implemented as an approved information
 * architecture rather than a new visual direction.
 *
 * What this screen is allowed to be: a destination for content that already exists. It adds no
 * write route, no verification mechanism, and no field that the Account page did not already
 * render. The registered-phone block is the SAME `AgentContactCard` the Account page mounts, not a
 * copy of it — so the OTP request, the verification-token exchange, the SMS preference toggle and
 * their error handling are literally one implementation, and there is no second code path that
 * could drift from the authoritative one.
 *
 * Design intent honoured literally: frame A081's own footnote is "Existing phone verification only;
 * no invented profile write." That is why there is no editable name/email/address field here — the
 * API exposes none, and inventing one would create a profile write the backend cannot honour.
 */
export const ContactDetailsScreen: React.FC = () => {
  const { agentId } = useAuthStore();

  const receivingQuery = useQuery({
    queryKey: ['agent-receiving-number', agentId],
    queryFn: getAgentReceivingNumber,
    enabled: !!agentId,
    staleTime: 30_000,
  });

  return (
    <ScrollView contentContainerStyle={styles.container} testID="contact-details-screen">
      <Text style={styles.title} accessibilityRole="header">Your contact details</Text>

      {/* Registered phone — the existing, authoritative verification surface. */}
      <AgentContactCard key={agentId ?? 'no-agent'} />

      {/* Receiving number — read-only, assigned by MonieNaija, not a verified phone. */}
      <Card style={styles.card} testID="contact-receiving-card">
        <Text style={styles.sectionTitle}>Receiving number</Text>
        <Text style={styles.muted}>Assigned by MonieNaija</Text>
        {receivingQuery.isLoading ? (
          <Text style={styles.muted} testID="contact-receiving-loading">
            Loading receiving number…
          </Text>
        ) : receivingQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="contact-receiving-error">
              {describeApiError(receivingQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void receivingQuery.refetch()}
              testID="contact-receiving-retry"
            />
          </View>
        ) : receivingQuery.data ? (
          <View>
            <Text selectable style={styles.receivingNumber} testID="contact-receiving-number">
              {receivingQuery.data.receivingNumber}
            </Text>
            <Text style={styles.muted}>
              Status: {receivingQuery.data.status}. Customers use this to send you money; it is not
              a phone number you verify.
            </Text>
          </View>
        ) : (
          <Text style={styles.muted} testID="contact-receiving-none">
            No receiving number is assigned to this agent yet.
          </Text>
        )}
      </Card>

      <Text style={styles.footnote}>
        Changing the phone number you control is done through verification above. MonieNaija does
        not offer a free-text profile edit here, because that would let an Agent change contact
        details without proving ownership of the number.
      </Text>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
    backgroundColor: brand.surface.page,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: brand.ink.strong,
  },
  sectionTitle: { fontSize: 18, fontWeight: '600', color: brand.ink.body },
  card: { marginBottom: 0 },
  muted: { color: brand.ink.muted, fontSize: 13 },
  errorText: { color: theme.colors.feedback.error, fontSize: 13, marginBottom: 8 },
  receivingNumber: {
    flexShrink: 1,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 1,
    color: brand.ink.strong,
    marginVertical: 4,
  },
  footnote: {
    fontSize: 12,
    color: brand.ink.muted,
    lineHeight: 18,
  },
});
