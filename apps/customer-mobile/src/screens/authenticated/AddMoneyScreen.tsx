import React, { useCallback, useEffect, useState } from 'react';
import {
  RefreshControl,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Feather } from '@expo/vector-icons';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { CustomerAccountApi, type CustomerDashboard } from '../../services/customer-account';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'AddMoney'>;

/**
 * ARENA 20 correction — "Add money".
 *
 * Launch scope: show the customer's MonieNaija receiving number with Copy and Share so anyone
 * can send them money. Agent posting instructions, funding history, incoming-limit diagnostics
 * and bank-account setup are removed from this screen (bank and provider selection arrive later
 * inside the same flow). The underlying funding rules are untouched — this screen only presents
 * the receiving identity the backend already issues.
 */
export const AddMoneyScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  const [dashboard, setDashboard] = useState<CustomerDashboard | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const projection = await CustomerAccountApi.dashboard();
      setDashboard(projection);
    } catch {
      setError('We could not load your receiving number. Pull down to retry.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    void load().finally(() => setIsRefreshing(false));
  }, [load]);

  const receivingNumber = dashboard?.receivingIdentity ?? null;

  const copyReceiving = useCallback(async () => {
    if (!receivingNumber) return;
    try {
      await Clipboard.setStringAsync(receivingNumber);
      setCopyFeedback('Receiving number copied.');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyFeedback('Copy did not work on this device. Long-press the number to copy it.');
    }
  }, [receivingNumber]);

  const shareReceiving = useCallback(async () => {
    if (!receivingNumber) return;
    const message = `My MonieNaija receiving number: ${receivingNumber}`;
    try {
      await Share.share({ title: 'My MonieNaija number', message });
    } catch {
      // No share sheet on this device or platform: copy the number instead and say so, rather
      // than silently leaving the customer unsure whether anything happened.
      try {
        await Clipboard.setStringAsync(receivingNumber);
        setCopyFeedback('Sharing is unavailable here, so your receiving number was copied.');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        setCopied(false);
        setCopyFeedback('Sharing and copy did not work on this device.');
      }
    }
  }, [receivingNumber]);

  if (isLoading) {
    return <LoadingState message="Checking your receiving number…" />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.board.green}
          />
        }
      >
        <Text style={styles.title}>Your receiving number</Text>

        {!!error && (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorText}>{error}</Text>
            <Button
              label="Try again"
              testID="add-money-retry"
              variant="outline"
              size="small"
              onPress={onRefresh}
            />
          </View>
        )}

        {!dashboard ? (
          // A failed read is not a missing wallet: never title it "No wallet to fund yet".
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Receiving number unavailable</Text>
            <Text style={styles.cardBody}>
              We could not confirm whether a wallet exists for this account. Try again, or pull down
              to refresh. No bank deposit details are shown here.
            </Text>
          </View>
        ) : !dashboard.balance.primary ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>No wallet to fund yet</Text>
            <Text style={styles.cardBody}>
              MonieNaija has not provisioned a wallet for this customer record, so there is nothing
              to credit. Funding becomes available once a wallet exists.
            </Text>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.cardIcon}>
                <Feather name="user" size={18} color={theme.colors.board.green} />
              </View>
              <View style={styles.cardHeadCopy}>
                <Text style={styles.cardTitle}>Your MonieNaija number</Text>
                <Text style={styles.cardSubtitle}>
                  Share it so anyone can send money to your wallet.
                </Text>
              </View>
            </View>

            <View style={styles.receivingRow}>
              <View style={styles.receivingCopy}>
                <Text style={styles.rowLabel}>Receiving number</Text>
                <Text style={styles.receivingValue} selectable>
                  {receivingNumber ?? 'Not issued yet'}
                </Text>
              </View>
            </View>

            {!receivingNumber ? (
              <Text style={styles.hint}>
                Your receiving number has not been issued yet. Contact support if someone needs to
                send you money.
              </Text>
            ) : (
              <View style={styles.actionRow}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Copy receiving number"
                  testID="copy-receiving"
                  onPress={() => void copyReceiving()}
                  style={[styles.actionPill, copied && styles.actionPillDone]}
                >
                  <Feather
                    name={copied ? 'check' : 'copy'}
                    size={16}
                    color={copied ? theme.colors.board.greenDeep : theme.colors.board.ink}
                  />
                  <Text style={[styles.actionPillText, copied && styles.actionPillTextDone]}>
                    {copied ? 'Copied' : 'Copy'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Share receiving number"
                  testID="share-receiving"
                  onPress={() => void shareReceiving()}
                  style={styles.actionPill}
                >
                  <Feather name="share-2" size={16} color={theme.colors.board.ink} />
                  <Text style={styles.actionPillText}>Share</Text>
                </TouchableOpacity>
              </View>
            )}
            {!!copyFeedback && (
              <Text style={styles.hint} accessibilityLiveRegion="polite">
                {copyFeedback}
              </Text>
            )}
          </View>
        )}

        <View style={styles.actions}>
          <Button
            label="Talk to support about funding"
            variant="outline"
            onPress={() =>
              navigation.navigate('CreateSupportTicket', {
                category: 'FUNDING',
                subject: 'Question about funding my wallet',
                description: 'Please help me fund my MonieNaija wallet.',
              })
            }
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: {
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.huge,
    gap: theme.spacing.md,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: theme.colors.board.greenDeep,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  errorBanner: {
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 12,
    padding: theme.spacing.md,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
  },
  card: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  cardIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.colors.board.tileMint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeadCopy: { flex: 1 },
  cardTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  cardSubtitle: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginTop: 2,
  },
  cardBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },
  receivingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.board.mint,
    borderRadius: 12,
    padding: theme.spacing.md,
  },
  receivingCopy: { flex: 1, flexShrink: 1 },
  rowLabel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.greenDeep,
  },
  receivingValue: {
    flexShrink: 1,
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginTop: 2,
    letterSpacing: 1,
  },
  actionRow: { flexDirection: 'row', gap: theme.spacing.sm },
  actionPill: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.board.mintChip,
    borderRadius: 999,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    flex: 1,
  },
  actionPillDone: { backgroundColor: theme.colors.board.mintStrong },
  actionPillText: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  actionPillTextDone: { color: theme.colors.board.greenDeep },
  hint: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    lineHeight: 18,
  },
  actions: { marginTop: theme.spacing.sm },
});
