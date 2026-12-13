import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../theme';
import { Button } from './Button';
import type { RootStackParamList } from '../navigation/types';

/**
 * ARENA 20 — N40 (v8 p65): the dedicated connection-unavailable state. Shown when a request
 * failed with a transport error (no HTTP response was ever received), never as a substitute for
 * a server outcome. "Try again" retries the exact action that failed; "Get help" reaches Support.
 * The copy never claims a payment succeeded or failed — it points the customer to check status.
 */
export const ConnectionUnavailableState: React.FC<{
  onRetry: () => void;
  retrying?: boolean;
}> = ({ onRetry, retrying = false }) => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <View style={styles.card} accessibilityRole="alert" testID="connection-unavailable">
      <Text style={styles.brand}>MonieNaija</Text>
      <Text style={styles.title}>Let's reconnect</Text>
      <Text style={styles.body}>Check your internet connection and try again.</Text>
      <Text style={styles.title}>Already submitted a payment?</Text>
      <Text style={styles.body}>Check its status before trying to send again.</Text>
      <Button label="Try again" loading={retrying} onPress={onRetry} />
      <Button
        label="Get help"
        variant="outline"
        disabled={retrying}
        onPress={() => navigation.navigate('Support')}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.lg,
  },
  brand: {
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: theme.colors.board.greenDeep,
  },
  title: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  body: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
  },
});
