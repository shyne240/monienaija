import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LoadingState } from '../../components/LoadingState';
import { formatNaira } from '../../components/TransferSteps';
import type { RootStackParamList } from '../../navigation/types';
import {
  describeSchedule,
  ScheduledTransferApi,
  showDay,
  type ScheduledTransfer,
} from '../../services/scheduled-transfers';
import { theme } from '../../theme';

const ENDED: Record<string, string> = {
  CANCELLED: 'Cancelled',
  FINISHED: 'Finished',
  STOPPED: 'Stopped after 3 payments could not be made',
};

export const ScheduledTransfersScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [items, setItems] = useState<ScheduledTransfer[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await ScheduledTransferApi.list());
      setError('');
    } catch {
      setError('Your scheduled transfers could not be loaded. Pull down to try again.');
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const cancel = async (id: string) => {
    setBusy(true);
    try {
      await ScheduledTransferApi.cancel(id);
      setAsking(null);
      await load();
    } catch {
      setError('This could not be cancelled just now. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!items && !error) return <LoadingState message="Loading your scheduled transfers…" />;
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load().finally(() => setRefreshing(false));
          }}
        />
      }
    >
      <Button
        label="New scheduled transfer"
        icon="plus"
        testID="new-schedule"
        onPress={() => navigation.navigate('NewScheduledTransfer')}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {items?.length === 0 ? (
        <Text style={styles.empty}>
          Nothing scheduled yet. Set up rent, school fees or anything you send regularly.
        </Text>
      ) : null}
      {(items ?? []).map((item) => {
        const active = item.status === 'ACTIVE';
        return (
          <Card key={item.id} variant="elevated" style={active ? undefined : styles.ended}>
            <View style={styles.row}>
              <Text style={styles.name}>{item.recipientName}</Text>
              <Text style={styles.amount}>{formatNaira(item.amountMinor)}</Text>
            </View>
            <Text style={styles.line}>{describeSchedule(item.frequency, item.startsOn)}</Text>
            {item.note ? <Text style={styles.line}>Note: {item.note}</Text> : null}
            <Text style={styles.line}>
              {active && item.nextRunOn ? `Next: ${showDay(item.nextRunOn)}` : ENDED[item.status]}
            </Text>
            {item.lastRun ? (
              <Text style={item.lastRun.outcome === 'SENT' ? styles.sent : styles.error}>
                {item.lastRun.outcome === 'SENT'
                  ? `Sent on ${showDay(item.lastRun.on)}`
                  : `Not sent on ${showDay(item.lastRun.on)} because ${item.lastRun.reason ?? 'it could not be completed'}`}
              </Text>
            ) : null}
            {active ? (
              asking === item.id ? (
                <View style={styles.buttons}>
                  <Button
                    label="Yes, cancel it"
                    testID="confirm-cancel"
                    loading={busy}
                    onPress={() => void cancel(item.id)}
                    style={styles.button}
                  />
                  <Button
                    label="Keep it"
                    variant="outline"
                    disabled={busy}
                    onPress={() => setAsking(null)}
                    style={styles.button}
                  />
                </View>
              ) : (
                <Button
                  label="Cancel"
                  variant="outline"
                  onPress={() => setAsking(item.id)}
                  style={styles.cancel}
                />
              )
            ) : null}
          </Card>
        );
      })}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: theme.spacing.huge },
  ended: { opacity: 0.65 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.md },
  name: {
    flex: 1,
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  amount: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  line: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm, marginTop: 4 },
  sent: { color: theme.colors.board.green, fontSize: theme.typography.sizes.sm, marginTop: 4 },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm, marginTop: 4 },
  empty: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.md,
    textAlign: 'center',
    padding: theme.spacing.lg,
  },
  buttons: { flexDirection: 'row', gap: theme.spacing.sm, marginTop: theme.spacing.md },
  button: { flex: 1 },
  cancel: { marginTop: theme.spacing.md },
});
