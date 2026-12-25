import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';
import { Button } from './Button';
import { UnavailableIllustration } from './UnavailableIllustration';

/**
 * ARENA 20 — N40 (v8 p65): the dedicated connection-unavailable state. Shown when a request
 * failed with a transport error (no HTTP response was ever received), never as a substitute for
 * a server outcome. "Try again" retries the exact action that failed; "Get help" is disabled while signed out.
 * The signed-out navigator has no Support route, so help is explicitly unavailable here.
 * The copy never claims a payment succeeded or failed — it points the customer to check status.
 */
export const ConnectionUnavailableState: React.FC<{
  onRetry: () => void;
  retrying?: boolean;
  /** Optional escape back to the form so a wrong entry is not trapped behind retry. */
  onEditDetails?: () => void;
  editDetailsLabel?: string;
}> = ({ onRetry, retrying = false, onEditDetails, editDetailsLabel = 'Edit details' }) => {
  return (
    <View style={styles.content} accessibilityRole="alert" testID="connection-unavailable">
      <UnavailableIllustration />
      <Text style={styles.title}>Let's reconnect</Text>
      <Text style={styles.body}>Check your internet connection and try again.</Text>
      <View style={styles.notice}>
        <Text style={styles.noticeTitle}>Already submitted a payment?</Text>
        <Text style={styles.noticeBody}>Check its status before trying to send again.</Text>
      </View>
      <View style={styles.actions}>
        <Button
          label="Try again"
          loading={retrying}
          accessibilityLabel="Try again"
          onPress={onRetry}
        />
        {onEditDetails ? (
          <Button
            label={editDetailsLabel}
            variant="text"
            disabled={retrying}
            onPress={onEditDetails}
          />
        ) : null}
        <Button label="Get help" variant="outline" disabled />
        <Text style={styles.helpUnavailable}>Help is not available here while signed out.</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  content: { flexGrow: 1, alignItems: 'center', gap: 12 },
  title: { fontSize: 24, fontWeight: '700', textAlign: 'center', color: theme.colors.board.ink },
  body: { fontSize: 14, lineHeight: 20, textAlign: 'center', color: theme.colors.neutral.slate },
  notice: {
    alignSelf: 'stretch',
    backgroundColor: theme.colors.board.creamTile,
    borderRadius: 14,
    padding: 16,
    gap: 4,
    marginTop: 8,
  },
  noticeTitle: { fontWeight: '700', color: theme.colors.board.ink },
  noticeBody: { fontSize: 14, lineHeight: 20, color: theme.colors.neutral.slate },
  actions: { alignSelf: 'stretch', gap: 8, marginTop: 'auto', paddingTop: 24 },
  helpUnavailable: { fontSize: 12, textAlign: 'center', color: theme.colors.neutral.slate },
});
