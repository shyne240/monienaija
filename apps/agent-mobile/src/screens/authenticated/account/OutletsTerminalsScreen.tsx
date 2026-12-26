import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../../theme';
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { OutletRow, TerminalRow } from '../../../components/OutletTerminalRows';
import { describeApiError, getAgentOutlets, getAgentTerminals } from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';

const { brand } = theme;

/**
 * A083 · Outlets and terminals — approved design, implemented as information architecture.
 *
 * Preserves the read-only lists the Account page already rendered, via the shared row components
 * rather than a second copy. Nothing here creates, edits, assigns or deletes: the API exposes no
 * such route, and the frame's footnote says "No create route invented."
 *
 * The empty state is the design's own: "No assigned outlets — Assigned outlets and terminals will
 * appear here." An Agent with no outlets is a normal, correct state, not an error, so it is
 * presented as information rather than a warning.
 */
export const OutletsTerminalsScreen: React.FC = () => {
  const { agentId } = useAuthStore();

  const outletsQuery = useQuery({
    queryKey: ['agent-outlets', agentId],
    queryFn: getAgentOutlets,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const terminalsQuery = useQuery({
    queryKey: ['agent-terminals', agentId],
    queryFn: getAgentTerminals,
    enabled: !!agentId,
    staleTime: 30_000,
  });

  const outlets = outletsQuery.data ?? [];
  const outletLabelById = new Map(outlets.map((o) => [o.id, o.displayName || o.name]));
  const isRefreshing = outletsQuery.isFetching || terminalsQuery.isFetching;

  return (
    <ScrollView contentContainerStyle={styles.container} testID="outlets-terminals-screen">
      <Text style={styles.title} accessibilityRole="header">Your locations and devices</Text>

      <Card style={styles.card} testID="outlets-card">
        <Text style={styles.sectionTitle}>Outlets</Text>
        {outletsQuery.isLoading ? (
          <Text style={styles.muted} testID="outlets-loading">
            Loading outlets…
          </Text>
        ) : outletsQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="outlets-error">
              {describeApiError(outletsQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void outletsQuery.refetch()}
              testID="outlets-retry"
            />
          </View>
        ) : outlets.length === 0 ? (
          <Text style={styles.muted} testID="outlets-empty">
            No assigned outlets. Assigned outlets and terminals will appear here.
          </Text>
        ) : (
          outlets.map((outlet, idx) => (
            <OutletRow key={outlet.id} outlet={outlet} last={idx === outlets.length - 1} />
          ))
        )}
      </Card>

      <Card style={styles.card} testID="terminals-card">
        <Text style={styles.sectionTitle}>Terminals</Text>
        {terminalsQuery.isLoading ? (
          <Text style={styles.muted} testID="terminals-loading">
            Loading terminals…
          </Text>
        ) : terminalsQuery.isError ? (
          <View>
            <Text style={styles.errorText} testID="terminals-error">
              {describeApiError(terminalsQuery.error)}
            </Text>
            <Button
              label="Retry"
              variant="outline"
              onPress={() => void terminalsQuery.refetch()}
              testID="terminals-retry"
            />
          </View>
        ) : !terminalsQuery.data || terminalsQuery.data.length === 0 ? (
          <Text style={styles.muted} testID="terminals-empty">
            No terminals registered for this agent. Devices assigned to you will appear here.
          </Text>
        ) : (
          terminalsQuery.data.map((terminal, idx) => (
            <TerminalRow
              key={terminal.id}
              terminal={terminal}
              outletName={
                terminal.outletId ? (outletLabelById.get(terminal.outletId) ?? null) : null
              }
              last={idx === (terminalsQuery.data?.length ?? 0) - 1}
            />
          ))
        )}
      </Card>

      <Button
        label={isRefreshing ? 'Refreshing…' : 'Refresh'}
        onPress={() => {
          void outletsQuery.refetch();
          void terminalsQuery.refetch();
        }}
        loading={isRefreshing}
        testID="outlets-refresh"
      />

      <Text style={styles.footnote}>
        Outlets and terminals are assigned by MonieNaija operations. This screen is read-only — to
        change an assignment, contact your institution.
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
  title: { fontSize: 26, fontWeight: '700', color: brand.ink.strong },
  sectionTitle: { fontSize: 18, fontWeight: '600', color: brand.ink.body },
  card: { marginBottom: 0 },
  muted: { color: brand.ink.muted, fontSize: 13, lineHeight: 19 },
  errorText: { color: theme.colors.feedback.error, fontSize: 13, marginBottom: 8 },
  footnote: { fontSize: 12, color: brand.ink.muted, lineHeight: 18 },
});
