import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  findNodeHandle,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Feather } from '@expo/vector-icons';
import { useBankName } from '../../services/bank-directory';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { LoadingState } from '../../components/LoadingState';
import { ApiClient } from '../../services/api-client';
import type { RootStackParamList } from '../../navigation/types';
import { anchoredMenuPosition, measureWindow } from '../../utils/anchored-menu';

interface SavedBeneficiaryRow {
  id: string;
  nickname: string | null;
  displayName: string;
  receivingNumber: string | null;
  beneficiaryType: string;
  bankCode?: string | null;
  saved?: boolean;
  status: string;
  isVerified: boolean;
  isActive: boolean;
}

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'SavedBeneficiaries'>;
type MenuAnchor = { row: SavedBeneficiaryRow; left: number; top: number };
const MENU_WIDTH = 148;
const MENU_HEIGHT = 56;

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
  const bankName = useBankName();
  const [rows, setRows] = useState<SavedBeneficiaryRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const [confirmRow, setConfirmRow] = useState<SavedBeneficiaryRow | null>(null);
  const containerRef = useRef<View>(null);
  const removingRef = useRef(false);
  const menuItemRef = useRef<React.ElementRef<typeof TouchableOpacity>>(null);
  const cancelRef = useRef<React.ElementRef<typeof TouchableOpacity>>(null);
  const menuButtons = useRef<Record<string, React.ElementRef<typeof TouchableOpacity> | null>>({});
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addNumber, setAddNumber] = useState('');
  const [addNickname, setAddNickname] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');

  const focusControl = useCallback((button: React.ElementRef<typeof TouchableOpacity> | null) => {
    if (!button) return;
    if (Platform.OS === 'web') {
      (button as unknown as { focus?: () => void }).focus?.();
    } else {
      const handle = findNodeHandle(button);
      if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
    }
  }, []);
  const restoreFocus = useCallback(
    (id: string) => {
      requestAnimationFrame(() => focusControl(menuButtons.current[id]));
    },
    [focusControl],
  );

  useEffect(() => {
    if (!menu && !confirmRow) return;
    const frame = requestAnimationFrame(() =>
      focusControl(confirmRow ? cancelRef.current : menuItemRef.current),
    );
    return () => cancelAnimationFrame(frame);
  }, [menu, confirmRow, focusControl]);

  const dismissMenu = useCallback(() => {
    if (!menu) return;
    const id = menu.row.id;
    setMenu(null);
    restoreFocus(id);
  }, [menu, restoreFocus]);

  const cancelRemoval = useCallback(() => {
    if (!confirmRow || removingId) return;
    const id = confirmRow.id;
    setConfirmRow(null);
    restoreFocus(id);
  }, [confirmRow, removingId, restoreFocus]);

  useEffect(() => {
    if (!menu && !confirmRow) return;
    const dismiss = () => {
      if (confirmRow) cancelRemoval();
      else dismissMenu();
      return true;
    };
    const back = BackHandler.addEventListener('hardwareBackPress', dismiss);
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('keydown', keydown);
    }
    return () => {
      back.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('keydown', keydown);
      }
    };
  }, [menu, confirmRow, dismissMenu, cancelRemoval]);

  const openMenu = (row: SavedBeneficiaryRow) => {
    const button = menuButtons.current[row.id];
    const container = containerRef.current;
    if (!button || !container) return;
    measureWindow(button, (anchor) => {
      measureWindow(container, (root) => {
        setMenu({
          row,
          ...anchoredMenuPosition(anchor, root, MENU_WIDTH, MENU_HEIGHT),
        });
      });
    });
  };

  const load = useCallback(async () => {
    setError('');
    try {
      const page = await ApiClient.get<{ items?: SavedBeneficiaryRow[] }>(
        '/customers/me/beneficiaries?limit=100',
      );
      // An account paid without saving stays usable, but it is not a saved beneficiary.
      setRows((page?.items ?? []).filter((row) => row.saved !== false));
      setLoaded(true);
    } catch {
      setError('Your saved beneficiaries could not be loaded. This list may be incomplete.');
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
    if (removingRef.current) return;
    removingRef.current = true;
    setRemovingId(row.id);
    try {
      await ApiClient.patch(`/customers/me/beneficiaries/${row.id}`, {
        status: 'DELETED',
      });
      setRows((items) => items.filter((item) => item.id !== row.id));
      setConfirmRow(null);
    } catch {
      setConfirmRow(null);
      restoreFocus(row.id);
      await load();
      setError(
        'Removal could not be confirmed. The list has been refreshed — check whether this beneficiary is still shown.',
      );
    } finally {
      removingRef.current = false;
      setRemovingId(null);
    }
  };

  const addRef = useRef(false);
  const add = async () => {
    if (addRef.current) return;
    const identifier = addNumber.trim();
    if (!/^\d{10,11}$/.test(identifier)) {
      setAddError('Enter the MonieNaija receiving number (10 or 11 digits).');
      return;
    }
    addRef.current = true;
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
      setAddError(
        'Saving could not be confirmed. Check the list before trying again so you do not save it twice.',
      );
      void load();
    } finally {
      addRef.current = false;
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
    <SafeAreaView ref={containerRef} style={styles.container}>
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
        <View style={styles.searchWrap}>
          <Feather name="search" size={18} color={theme.colors.neutral.slate} accessible={false} />
          <TextInput
            accessibilityLabel="Search beneficiaries"
            testID="beneficiary-search"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Search beneficiaries"
            placeholderTextColor={theme.colors.neutral.gray}
            value={search}
            onChangeText={setSearch}
            style={styles.search}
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

        {!!error && loaded && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}

        {visible.length === 0 && !loaded ? (
          <>
            <Text style={styles.empty}>
              Your saved beneficiaries could not be loaded, so this is not an empty list.
            </Text>
            <Button label="Try again" variant="outline" onPress={() => void load()} />
          </>
        ) : visible.length === 0 ? (
          <Text style={styles.empty}>
            {rows.length === 0
              ? 'You have no saved beneficiaries yet. Turn on Save recipient when you send money, or add one here.'
              : 'No saved beneficiary matches your search.'}
          </Text>
        ) : (
          visible.map((row, index) => {
            const name = row.nickname || row.displayName || '?';
            const initials =
              name
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part.charAt(0))
                .join('')
                .toUpperCase() || '?';
            const number = row.receivingNumber;
            return (
              <View key={row.id} style={styles.rowCard} testID={`beneficiary-${row.id}`}>
                <View style={styles.row}>
                  <View
                    style={[
                      styles.avatar,
                      index % 3 === 0 && styles.avatarCream,
                      index % 3 === 2 && styles.avatarPeach,
                    ]}
                  >
                    <Text style={styles.avatarText}>{initials}</Text>
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowName}>{name}</Text>
                    <Text style={styles.rowMeta}>
                      {number ? `•••• ${number.slice(-4)}` : row.displayName}
                      {row.beneficiaryType === 'BANK_ACCOUNT'
                        ? ` · ${bankName(row.bankCode)}`
                        : ' · MonieNaija'}
                      {row.status !== 'ACTIVE' ? ` · ${row.status}` : ''}
                    </Text>
                  </View>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Manage ${name}`}
                    accessibilityState={{ expanded: menu?.row.id === row.id }}
                    ref={(node) => {
                      menuButtons.current[row.id] = node;
                    }}
                    testID={`manage-${row.id}`}
                    onPress={() => openMenu(row)}
                    style={styles.manageButton}
                  >
                    <Feather name="more-vertical" size={19} color={theme.colors.board.ink} />
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}

        <Button
          label="Add beneficiary"
          icon="plus"
          variant="mint"
          testID="add-beneficiary-open"
          onPress={() => {
            setAddOpen((value) => !value);
            setAddError('');
          }}
        />

        {rows.length >= 100 ? (
          <Text style={styles.footnote}>
            Showing the first 100 beneficiaries. Search only covers this list.
          </Text>
        ) : null}
        <Text style={styles.footnote}>
          Removing a beneficiary does not change past transactions. Saved names are not renamed
          here.
        </Text>
      </ScrollView>
      {menu ? (
        <View style={styles.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss recipient menu"
            testID="dismiss-recipient-menu"
            style={StyleSheet.absoluteFill}
            onPress={dismissMenu}
          />
          <View testID="recipient-menu" style={[styles.menu, { left: menu.left, top: menu.top }]}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Remove ${menu.row.nickname || menu.row.displayName}`}
              ref={menuItemRef}
              testID={`remove-${menu.row.id}`}
              style={styles.menuItem}
              onPress={() => {
                setConfirmRow(menu.row);
                setMenu(null);
              }}
            >
              <Feather name="trash-2" size={19} color={theme.colors.feedback.error} />
              <Text style={styles.removeText}>Remove</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
      {confirmRow ? (
        <View style={[styles.overlay, styles.confirmOverlay]} accessibilityViewIsModal>
          <View style={styles.confirmCard} accessibilityRole="alert" testID="remove-confirmation">
            <Text style={styles.confirmTitle}>Remove beneficiary?</Text>
            <Text style={styles.confirmBody}>
              Remove {confirmRow.nickname || confirmRow.displayName} from your saved beneficiaries?
              Past transactions will not change.
            </Text>
            <View style={styles.confirmActions}>
              <TouchableOpacity
                accessibilityRole="button"
                ref={cancelRef}
                testID="cancel-remove"
                disabled={removingId !== null}
                onPress={cancelRemoval}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <Button
                accessibilityRole="button"
                label="Remove beneficiary"
                testID="confirm-remove"
                loading={removingId !== null}
                disabled={removingId !== null}
                onPress={() => void remove(confirmRow)}
              />
            </View>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: {
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.huge,
    gap: theme.spacing.md,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 999,
    paddingHorizontal: theme.spacing.md,
    minHeight: 48,
  },
  search: {
    flex: 1,
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    paddingVertical: theme.spacing.sm,
    minHeight: 44,
  },
  addCard: {
    backgroundColor: theme.colors.surface.cream,
    borderRadius: 12,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  addActions: { gap: theme.spacing.xs },
  rowCard: {
    backgroundColor: theme.colors.surface.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    padding: theme.spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.colors.board.mint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCream: { backgroundColor: theme.colors.board.cream },
  avatarPeach: { backgroundColor: theme.colors.surface.cream },
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 10 },
  menu: {
    position: 'absolute',
    width: MENU_WIDTH,
    height: MENU_HEIGHT,
    backgroundColor: theme.colors.surface.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 7,
  },
  menuItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
  },
  removeText: {
    color: theme.colors.feedback.error,
    fontSize: 14,
    fontWeight: '600',
  },
  confirmOverlay: {
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'center',
    padding: 20,
  },
  confirmCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  confirmTitle: {
    color: theme.colors.board.ink,
    fontSize: 18,
    fontWeight: '700',
  },
  confirmBody: {
    color: theme.colors.neutral.charcoal,
    fontSize: 14,
    lineHeight: 20,
  },
  confirmActions: { gap: 8, marginTop: 8 },
  cancelButton: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.colors.board.green,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: theme.colors.board.green,
    fontSize: 14,
    fontWeight: '600',
  },
  manageButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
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
  rowMeta: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  empty: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  error: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
  },
  footnote: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    lineHeight: 18,
  },
});
