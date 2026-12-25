import React from 'react';
import { Image, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { RootStackParamList } from '../../navigation/types';

// Decorative artwork cropped from approved Customer v8 N13.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const cardsArt = require('../../../assets/cards-empty-approved-v8.png');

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
        <Image
          source={cardsArt}
          style={styles.art}
          resizeMode="contain"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="cards-empty-illustration"
        />
        <Text style={styles.title} accessibilityRole="header">
          No cards yet
        </Text>
        <Text style={styles.body}>
          When a card is available for your account, you’ll find it here.
        </Text>
        <Text style={styles.supportLine}>
          Need help with your wallet? Our support team is here.
        </Text>
        <View style={styles.actions}>
          <Button
            label="Contact support"
            testID="cards-contact-support"
            onPress={() => navigation.navigate('Support')}
          />
          <Button
            label="Back to Home"
            testID="cards-back-home"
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
    paddingHorizontal: theme.spacing.xl,
    paddingTop: theme.spacing.xl,
    paddingBottom: theme.spacing.xl,
    gap: theme.spacing.md,
  },
  art: { width: 190, height: 160 },
  title: {
    fontSize: 24,
    textAlign: 'center',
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
  actions: {
    alignSelf: 'stretch',
    gap: theme.spacing.sm,
    marginTop: 'auto',
    paddingTop: theme.spacing.xl,
  },
});
