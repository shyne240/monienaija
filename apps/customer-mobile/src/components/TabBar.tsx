import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../theme';
import { RootStackParamList } from '../navigation/types';

/**
 * ARENA 20 (O06/O15) — the approved footer navigation: Home / Transfer / History / Profile.
 *
 * The Transfer item always opens the chooser screen that exposes the two separate routes
 * (To MonieNaija, To Banks); it never opens a shared mode-toggle transfer form.
 * Rendered as a fixed bar below screen content on the four tab roots only.
 */

type TabKey = 'Home' | 'Transfer' | 'History' | 'Profile';

type Navigation = NativeStackNavigationProp<RootStackParamList>;

const TABS: Array<{
  key: TabKey;
  label: string;
  icon: keyof typeof Feather.glyphMap;
  route: 'Home' | 'TransferChooser' | 'Transactions' | 'Profile';
}> = [
  { key: 'Home', label: 'Home', icon: 'home', route: 'Home' },
  {
    key: 'Transfer',
    label: 'Transfer',
    icon: 'send',
    route: 'TransferChooser',
  },
  { key: 'History', label: 'History', icon: 'clock', route: 'Transactions' },
  { key: 'Profile', label: 'Profile', icon: 'user', route: 'Profile' },
];

export function TabBar({ active }: { active: TabKey }) {
  const navigation = useNavigation<Navigation>();
  return (
    <View style={styles.bar} accessibilityRole="tablist" accessibilityLabel="Footer navigation">
      {TABS.map((tab) => {
        const selected = tab.key === active;
        return (
          <TouchableOpacity
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected }}
            style={styles.item}
            disabled={selected}
            onPress={() => {
              if (!selected) navigation.navigate(tab.route);
            }}
          >
            <Feather
              name={tab.icon}
              size={20}
              color={selected ? theme.colors.board.green : theme.colors.neutral.slate}
            />
            <Text style={[styles.label, selected && styles.labelActive]}>{tab.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: theme.colors.neutral.white,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.board.hairline,
    paddingTop: 8,
    paddingBottom: 12,
    paddingHorizontal: 8,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    minHeight: 44,
    justifyContent: 'center',
  },
  label: {
    fontSize: 11,
    color: theme.colors.neutral.slate,
    fontWeight: '500',
  },
  labelActive: {
    color: theme.colors.board.green,
    fontWeight: '700',
  },
});
