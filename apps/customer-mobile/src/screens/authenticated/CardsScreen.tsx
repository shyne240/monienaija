import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Cards'>;

/**
 * ARENA 20 — Board 02's Cards tile destination.
 *
 * MonieNaija has no card product in the customer backend, so this screen never invents a card,
 * a balance or an action. It states the real condition (no cards are issued for this account
 * yet) and offers the paths that do exist: support, and back to the dashboard.
 */
export const CardsScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.iconTile}>
          <Feather name="credit-card" size={30} color={theme.colors.board.green} />
        </View>
        <Text style={styles.title}>No cards yet</Text>
        <Text style={styles.body}>
          When a card is available for your account, you’ll find it here.
        </Text>
        <Text style={styles.supportLine}>
          Need help with your wallet? Our support team is here.
        </Text>
        <View style={styles.actions}>
          <Button
            label="Contact support"
            icon="headphones"
            variant="mint"
            onPress={() => navigation.navigate('Support')}
          />
          <Button
            label="Back to Home"
            variant="outline"
            onPress={() => navigation.navigate('Home')}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
    gap: theme.spacing.md,
  },
  iconTile: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: theme.colors.board.creamTile,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  body: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
    lineHeight: 20,
  },
  supportLine: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
    lineHeight: 20,
  },
  actions: { alignSelf: 'stretch', gap: theme.spacing.sm, marginTop: theme.spacing.md },
});
