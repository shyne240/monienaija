import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../../theme';
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { CapabilitiesList } from '../../../components/CapabilitiesList';
import { LimitsSummary } from '../../../components/LimitsSummary';
import { describeApiError, getAgentCapabilities, getAgentLimits } from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';

const { brand } = theme;

/**
 * A082 · Services and limits — approved design, implemented as information architecture.
 *
 * Preserves exactly what the Account page already exposed: the backend-authoritative capability
 * evaluation and the configured transaction limits. Nothing is recomputed client-side and nothing
 * is invented.
 *
 * The design's footnote is the constraint that matters: "Never substitute illustrative limits for
 * configured values." That is why this screen renders the `LimitsSummary`-equivalent state machine
 * that the Account page used — loading / error+retry / not-configured / configured — and never a
 * placeholder number. A fabricated ₦ figure in a limits panel is the kind of thing an Agent quotes
 * to a customer.
 *
 * `CapabilitiesList` is reused rather than re-implemented so the canonical-service labels
 * (Cash → Wallet etc.) and the fail-closed presentation come from one place.
 */
export const ServicesLimitsScreen: React.FC = () => {
  const { agentId } = useAuthStore();

  const capabilitiesQuery = useQuery({
    queryKey: ['agent-capabilities', agentId],
    queryFn: getAgentCapabilities,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const limitsQuery = useQuery({
    queryKey: ['agent-limits', agentId],
    queryFn: getAgentLimits,
    enabled: !!agentId,
    staleTime: 30_000,
  });

  const refresh = () => {
    void capabilitiesQuery.refetch();
    void limitsQuery.refetch();
  };
  const isRefreshing = capabilitiesQuery.isFetching || limitsQuery.isFetching;

  return (
    <ScrollView contentContainerStyle={styles.container} testID="services-limits-screen">
      <Text style={styles.title} accessibilityRole="header">Your available services</Text>

      <Card style={styles.card} testID="services-capabilities-card">
        {capabilitiesQuery.isLoading ? (
          <Text style={styles.muted} testID="services-loading">
            Loading services…
          </Text>
        ) : capabilitiesQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="services-error">
              {describeApiError(capabilitiesQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void capabilitiesQuery.refetch()}
              testID="services-retry"
            />
          </View>
        ) : capabilitiesQuery.data ? (
          <CapabilitiesList
            capabilities={capabilitiesQuery.data}
            testID="services-capabilities-list"
          />
        ) : null}
      </Card>

      <View style={styles.notice} testID="services-limits-notice">
        <Text style={styles.noticeTitle}>Your limits</Text>
        <Text style={styles.noticeBody}>
          Limits are set by your institution. View the latest values before a transaction.
        </Text>
      </View>

      <Card style={styles.card} testID="services-limits-card">
        <Text style={styles.sectionTitle}>Transaction limits</Text>
        {limitsQuery.isLoading ? (
          <Text style={styles.muted} testID="services-limits-loading">
            Loading limits…
          </Text>
        ) : limitsQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="services-limits-error">
              {describeApiError(limitsQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void limitsQuery.refetch()}
              testID="services-limits-retry"
            />
          </View>
        ) : limitsQuery.data ? (
          <LimitsSummary products={limitsQuery.data.products} />
        ) : null}
        <Text style={styles.footnote}>
          Limits are enforced by MonieNaija on every transaction. This view is informational and
          refreshes with the server.
        </Text>
      </Card>

      <Button
        label={isRefreshing ? 'Refreshing…' : 'Refresh'}
        onPress={() => void refresh()}
        loading={isRefreshing}
        testID="services-refresh"
      />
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
  title: { fontSize: 26, fontWeight: '700', color: brand.ink.strong },
  sectionTitle: { fontSize: 18, fontWeight: '600', color: brand.ink.body },
  card: { marginBottom: 0 },
  muted: { color: brand.ink.muted, fontSize: 13 },
  errorText: { color: theme.colors.feedback.error, fontSize: 13, marginBottom: 8 },
  notice: {
    backgroundColor: brand.alert.amberWash,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    gap: 2,
  },
  noticeTitle: { color: brand.alert.amberInk, fontSize: 14, fontWeight: '700' },
  noticeBody: { color: brand.alert.amberInk, fontSize: 13, lineHeight: 18 },
  footnote: { fontSize: 12, color: brand.ink.muted, lineHeight: 18, marginTop: 8 },
  limitRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: brand.border.base,
  },
  limitLabel: { color: brand.ink.body, fontSize: 14 },
  limitValue: { color: brand.ink.strong, fontSize: 14, fontWeight: '600' },
});
