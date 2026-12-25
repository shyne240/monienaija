import React, { useState } from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';

export const SUPPORT_EMAIL = 'support@monienaija.com.ng';
export const SUPPORT_PHONE = '08125100174';

const CONTACTS = [
  {
    id: 'phone',
    icon: 'phone',
    label: 'Call support, 24 hours',
    copied: 'Phone number copied',
    value: SUPPORT_PHONE,
    url: 'tel:+2348125100174',
  },
  {
    id: 'email',
    icon: 'mail',
    label: 'Email support',
    copied: 'Email address copied',
    value: SUPPORT_EMAIL,
    url: `mailto:${SUPPORT_EMAIL}`,
  },
] as const;

/** Opens the dialler or email app. If the phone has neither, the detail is copied instead. */
export const SupportContact: React.FC = () => {
  const [copied, setCopied] = useState<string | null>(null);
  const open = async (contact: (typeof CONTACTS)[number]) => {
    try {
      await Linking.openURL(contact.url);
    } catch {
      try {
        await Clipboard.setStringAsync(contact.value);
        setCopied(contact.id);
      } catch {
        // The number or address stays on screen to be typed by hand.
      }
    }
  };
  return (
    <View style={styles.list}>
      {CONTACTS.map((contact) => (
        <TouchableOpacity
          key={contact.id}
          accessibilityRole="button"
          accessibilityLabel={`${contact.label}: ${contact.value}`}
          testID={`support-${contact.id}`}
          onPress={() => void open(contact)}
          style={styles.row}
        >
          <Feather name={contact.icon} size={18} color={theme.colors.board.green} />
          <View style={styles.copy}>
            <Text style={styles.label}>
              {copied === contact.id ? contact.copied : contact.label}
            </Text>
            <Text style={styles.value}>{contact.value}</Text>
          </View>
        </TouchableOpacity>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  list: { marginVertical: theme.spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    minHeight: 48,
  },
  copy: { flex: 1 },
  label: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  value: {
    color: theme.colors.board.green,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
});
