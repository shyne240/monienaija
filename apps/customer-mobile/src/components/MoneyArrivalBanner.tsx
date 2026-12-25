import React, { useEffect } from 'react';
import { AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';

import type { RootStackParamList } from '../navigation/types';
import { checkForMoney, resetMoneyAlerts, useMoneyAlerts } from '../services/money-alerts';
import { useAuthStore } from '../store/auth-store';
import { theme } from '../theme';

const CHECK_EVERY_MS = 30_000;
const SHOW_FOR_MS = 8_000;

/**
 * Tells the customer when money arrives while the app is open, and on opening it for anything that
 * arrived while it was closed. The full message stays on the Notifications page.
 */
export const MoneyArrivalBanner: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const customerId = useAuthStore((state) => (state.isAuthenticated ? state.customerId : null));
  const { arrivals, dismiss } = useMoneyAlerts();

  useEffect(() => {
    if (!customerId) {
      resetMoneyAlerts();
      return;
    }
    const check = () => {
      if (AppState.currentState !== 'background') void checkForMoney(customerId).catch(() => {});
    };
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [customerId]);

  useEffect(() => {
    if (!arrivals.length) return;
    const timer = setTimeout(dismiss, SHOW_FOR_MS);
    return () => clearTimeout(timer);
  }, [arrivals, dismiss]);

  const [first] = arrivals;
  if (!first || !customerId) return null;
  const several = arrivals.length > 1;
  const open = () => {
    dismiss();
    if (!several && first.transactionId)
      navigation.navigate('TransactionDetail', { transactionId: first.transactionId });
    else navigation.navigate('Notifications');
  };
  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { top: insets.top + theme.spacing.sm }]}
      testID="money-arrival"
    >
      <TouchableOpacity
        style={styles.card}
        onPress={open}
        accessibilityRole="button"
        accessibilityLiveRegion="assertive"
        activeOpacity={0.9}
      >
        <View style={styles.icon}>
          <Feather name="arrow-down-left" size={18} color={theme.colors.board.green} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>{several ? 'New money in your wallet' : first.title}</Text>
          <Text style={styles.body} numberOfLines={2}>
            {several ? `${arrivals.length} payments arrived. Tap to see them.` : first.message}
          </Text>
        </View>
        <TouchableOpacity
          onPress={dismiss}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Feather name="x" size={18} color={theme.colors.neutral.slate} />
        </TouchableOpacity>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: theme.spacing.md, right: theme.spacing.md, zIndex: 50 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.neutral.white,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mintSoft,
  },
  copy: { flex: 1 },
  title: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  body: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm, marginTop: 2 },
});
