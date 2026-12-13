import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Feather } from '@expo/vector-icons';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { LoadingState } from '../../components/LoadingState';
import { ApiClient } from '../../services/api-client';
import type { RootStackParamList } from '../../navigation/types';

interface SavedBeneficiaryRow {
  id: string;
  nickname: string | null;
  displayName: string;
  receivingNumber: string | null;
  beneficiaryType: string;
  status: string;
  isVerified: boolean;
  isActive: boolean;
}

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'SavedBeneficiaries'>;

/**
 * ARENA 20 — O24 (v8 p13 "Saved beneficiaries"): the dedicated management surface.
 *
 * Deliberate constraints:
 *  - Remove is the approved per-row action (audited PATCH status=DELETED on the server).
 *    Renaming is deliberately NOT offered here until its audit/migration proposal is approved.
 *  - Saving preference and bank-identity migrations remain separately unapproved: this screen
 *    only manages rows the customer already saved through the real transfer/withdrawal flows.
 *  - The list is the customer's own projection (`GET /customers/me/beneficiaries`); nothing is
 *    fabricated locally and a failed read is shown honestly.
 */
export const SavedBeneficiariesScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const [rows, setRows] = useState<SavedBeneficiaryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [manage, setManage] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addNumber, setAddNumber] = useState('');
  const [addNickname, setAddNickname] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const page = await ApiClient.get<{ items?: SavedBeneficiaryRow[] }>(
        '/customers/me/beneficiaries?limit=100',
      );
      setRows(Array.isArray(page?.items) ? page.items : []);
    } catch {
      setError('Your saved beneficiaries could not be loaded. Nothing was changed.');
    }
  }, []);

  useEffect(() => {
    let live = true;
    setIsLoading(true);
    void load().finally(() => {
      if (live) setIsLoading(false);
    });
    return () => {
      live = false;
    };
  }, [load]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    void load().finally(() => setIsRefreshing(false));
  }, [load]);

  const remove = async (row: SavedBeneficiaryRow) => {
    if (removingId) return;
    setRemovingId(row.id);
    try {
      await ApiClient.patch(`/customers/me/beneficiaries/${row.id}`, { status: 'DELETED' });
      setRows((items) => items.filter((item) => item.id !== row.id));
    } catch {
      setError('This beneficiary could not be removed. Nothing was changed — try again.');
    } finally {
      setRemovingId(null);
    }
  };

  const add = async () => {
    const identifier = addNumber.trim();
    if (!/^\d{10,11}$/.test(identifier)) {
      setAddError('Enter the MonieNaija receiving number (10 or 11 digits).');
      return;
    }
    setAddBusy(true);
    setAddError('');
    try {
      const created = await ApiClient.post<SavedBeneficiaryRow>('/customers/me/beneficiaries', {
        beneficiaryIdentifier: identifier,
        ...(addNickname.trim() ? { nickname: addNickname.trim() } : {}),
      });
      setRows((items) => [created, ...items.filter((item) => item.id !== created.id)]);
      setAddNumber('');
      setAddNickname('');
      setAddOpen(false);
    } catch {
      setAddError('That beneficiary could not be saved. Check the number and try again.');
    } finally {
      setAddBusy(false);
    }
  };

  const query = search.trim().toLowerCase();
  const visible = query
    ? rows.filter((row) =>
        [row.nickname, row.displayName, row.receivingNumber]
          .filter((value): value is string => typeof value === 'string')
          .some((value) => value.toLowerCase().includes(query)),
      )
    : rows;

  if (isLoading) {
    return <LoadingState message="Loading your saved beneficiaries…" />;
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.board.green]}
            tintColor={theme.colors.board.green}
          />
        }
      >
        <Text style={styles.eyebrow}>Transfers</Text>
        <Text style={styles.title}>Saved beneficiaries</Text>

        <Input
          testID="beneficiary-search"
          autoCapitalize="none"
          autoCorrect={false}
          label="Search"
          placeholder="Name or receiving number"
          value={search}
          onChangeText={setSearch}
        />

        <View style={styles.toolbar}>
          <Button
            label={manage ? 'Done' : 'Manage'}
            variant="outline"
            size="small"
            testID="manage-toggle"
            onPress={() => setManage((value) => !value)}
          />
          <Button
            label="+ Add beneficiary"
            size="small"
            testID="add-beneficiary-open"
            onPress={() => {
              setAddOpen((value) => !value);
              setAddError('');
            }}
          />
        </View>

        {addOpen ? (
          <View style={styles.addCard} testID="add-beneficiary-form">
            <Input
              testID="add-beneficiary-number"
              keyboardType="number-pad"
              label="Receiving number"
              placeholder="e.g. 08012345678"
              value={addNumber}
              onChangeText={(text) => {
                setAddNumber(text.replace(/[^\d]/g, ''));
                if (addError) setAddError('');
              }}
            />
            <Input
              testID="add-beneficiary-nickname"
              label="Name (optional)"
              placeholder="e.g. Ada"
              value={addNickname}
              onChangeText={setAddNickname}
            />
            {addError ? (
              <Text style={styles.error} accessibilityRole="alert">
                {addError}
              </Text>
            ) : null}
            <View style={styles.addActions}>
              <Button
                label="Save beneficiary"
                loading={addBusy}
                disabled={addBusy}
                onPress={() => void add()}
              />
              <Button
                label="Cancel"
                variant="text"
                disabled={addBusy}
                onPress={() => {
                  setAddOpen(false);
                  setAddNumber('');
                  setAddNickname('');
                  setAddError('');
                }}
              />
            </View>
          </View>
        ) : null}

        {!!error && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}

        {visible.length === 0 ? (
          <Text style={styles.empty}>
            {rows.length === 0
              ? 'You have no saved beneficiaries yet. They are saved automatically when you send money or withdraw.'
              : 'No saved beneficiary matches your search.'}
          </Text>
        ) : (
          visible.map((row) => (
            <View key={row.id} style={styles.row} testID={`beneficiary-${row.id}`}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {(row.nickname || row.displayName || '?').charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.rowText}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {row.nickname || row.displayName}
                </Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {row.receivingNumber ?? row.displayName}
                  {row.status !== 'ACTIVE' ? ` · ${row.status}` : ''}
                </Text>
              </View>
              {manage ? (
                <Button
                  label="Remove"
                  variant="outline"
                  size="small"
                  testID={`remove-${row.id}`}
                  loading={removingId === row.id}
                  disabled={removingId !== null}
                  onPress={() => void remove(row)}
                />
              ) : (
                <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
              )}
            </View>
          ))
        )}

        <Text style={styles.footnote}>
          Removing a beneficiary does not change past transactions. Saved names are not renamed
          here.
        </Text>

        <Button label="Back" variant="text" onPress={() => navigation.goBack()} />
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge, gap: theme.spacing.md },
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
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  addCard: {
    backgroundColor: theme.colors.surface.cream,
    borderRadius: 12,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  addActions: { gap: theme.spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: theme.spacing.md,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.board.mint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.greenDeep,
    fontSize: theme.typography.sizes.sm,
  },
  rowText: { flex: 1, gap: 2 },
  rowName: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  rowMeta: { fontSize: theme.typography.sizes.xs, color: theme.colors.neutral.slate },
  empty: { fontSize: theme.typography.sizes.sm, color: theme.colors.neutral.slate },
  error: { fontSize: theme.typography.sizes.sm, color: theme.colors.feedback.error },
  footnote: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    lineHeight: 18,
  },
});
