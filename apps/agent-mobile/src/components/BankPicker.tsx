import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { brand, theme } from '../theme';
import type { BankDirectoryEntry } from '../services/bank-directory';
import { Button } from './Button';
import { Input } from './Input';

/** Choose a bank by name, as in the customer app. Nobody has to know a bank code. */
export const BankPicker: React.FC<{
  banks: BankDirectoryEntry[];
  failed: boolean;
  chosen: string;
  onChoose: (bankCode: string) => void;
  onRetry: () => void;
}> = ({ banks, failed, chosen, onChoose, onRetry }) => {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const current = banks.find((bank) => bank.bankCode === chosen);
  const shown = banks.filter((bank) =>
    `${bank.bankName} ${bank.shortName}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <View style={styles.block}>
      <Text style={styles.label}>Bank</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={current ? `Bank: ${current.bankName}` : 'Choose bank'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((now) => !now)}
        style={styles.field}
        testID="bank-picker-toggle"
      >
        <Text style={[styles.value, !current && styles.hint]}>
          {current?.bankName ?? 'Choose bank'}
        </Text>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={20} color={brand.green.main} />
      </Pressable>
      {open && (
        <View style={styles.list}>
          <Input
            icon="search"
            accessibilityLabel="Search banks"
            placeholder="Search banks"
            value={query}
            onChangeText={setQuery}
            testID="bank-search"
          />
          {failed ? (
            <Button label="Load the banks again" variant="outline" onPress={onRetry} />
          ) : (
            <ScrollView
              style={styles.scroll}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
            >
              {shown.map((bank) => (
                <Pressable
                  key={bank.bankCode}
                  accessibilityRole="button"
                  accessibilityLabel={bank.bankName}
                  onPress={() => {
                    onChoose(bank.bankCode);
                    setOpen(false);
                    setQuery('');
                  }}
                  style={styles.item}
                  testID={`bank-option-${bank.bankCode}`}
                >
                  <Text style={styles.value}>{bank.bankName}</Text>
                </Pressable>
              ))}
              {shown.length === 0 && <Text style={styles.hint}>No bank with that name.</Text>}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  block: { marginBottom: theme.spacing.lg },
  label: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    marginBottom: theme.spacing.xs,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing.md,
  },
  value: { flexShrink: 1, fontSize: theme.typography.sizes.base, color: brand.ink.strong },
  hint: { color: brand.ink.muted },
  list: { marginTop: theme.spacing.sm },
  scroll: { maxHeight: 260 },
  item: {
    minHeight: 48,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: brand.surface.tileBorder,
  },
});
