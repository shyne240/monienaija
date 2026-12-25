import React from 'react';
import { SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { RootStackParamList } from '../../navigation/types';
import { TabBar } from '../../components/TabBar';

type Props = NativeStackScreenProps<RootStackParamList, 'TransferChooser'>;

/**
 * ARENA 20 (O06) — Transfer chooser.
 *
 * The footer's Transfer entry exposes the two approved journeys as separate routes:
 * To MonieNaija (internal wallet accounts only) and To Banks (external institutions).
 * There is deliberately no Wallet/Bank toggle and no shared mode form anywhere in this
 * screen or the journeys it opens.
 */
export function TransferChooserScreen({ navigation }: Props) {
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.title}>Transfer</Text>
        <Text style={styles.subtitle}>Choose where you’re sending money.</Text>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="To MonieNaija"
          testID="route-to-monienaija"
          style={[styles.routeCard, styles.routeCardMint]}
          onPress={() => navigation.navigate('SendMoney')}
        >
          <View style={[styles.routeIcon, styles.routeIconGreen]}>
            <Feather name="send" size={22} color={theme.colors.neutral.white} />
          </View>
          <View style={styles.routeText}>
            <Text style={styles.routeTitle}>To MonieNaija</Text>
            <Text style={styles.routeDescription}>
              Send to another MonieNaija account — the name is checked before you continue.
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color={theme.colors.neutral.slate} />
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="To Banks"
          testID="route-to-banks"
          style={[styles.routeCard, styles.routeCardCream]}
          onPress={() => navigation.navigate('BankTransfer')}
        >
          <View style={[styles.routeIcon, styles.routeIconOrange]}>
            <Feather name="grid" size={22} color={theme.colors.neutral.white} />
          </View>
          <View style={styles.routeText}>
            <Text style={styles.routeTitle}>To Banks</Text>
            <Text style={styles.routeDescription}>
              Send to any supported bank account — the account name is checked with the bank before
              you continue.
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color={theme.colors.neutral.slate} />
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Scheduled transfers"
          testID="route-to-scheduled"
          style={styles.routeCard}
          onPress={() => navigation.navigate('ScheduledTransfers')}
        >
          <View style={[styles.routeIcon, styles.routeIconGreen]}>
            <Feather name="calendar" size={22} color={theme.colors.neutral.white} />
          </View>
          <View style={styles.routeText}>
            <Text style={styles.routeTitle}>Scheduled transfers</Text>
            <Text style={styles.routeDescription}>
              Send automatically on a day you choose, once, every week or every month.
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color={theme.colors.neutral.slate} />
        </TouchableOpacity>
      </View>
      <TabBar active="Transfer" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.neutral.white,
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 12,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: theme.colors.board.ink,
  },
  subtitle: {
    fontSize: 15,
    color: theme.colors.neutral.slate,
    marginBottom: 8,
  },
  routeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
  },
  routeCardMint: {
    backgroundColor: theme.colors.board.mint,
    borderColor: theme.colors.board.mintLine,
  },
  routeCardCream: {
    backgroundColor: theme.colors.board.cream,
    borderColor: theme.colors.board.creamTile,
  },
  routeIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeIconGreen: {
    backgroundColor: theme.colors.board.green,
  },
  routeIconOrange: {
    backgroundColor: theme.colors.board.orange,
  },
  routeText: {
    flex: 1,
    gap: 4,
  },
  routeTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  routeDescription: {
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.neutral.slate,
  },
});
