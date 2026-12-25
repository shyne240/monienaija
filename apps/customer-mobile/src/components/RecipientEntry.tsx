import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';
import { FormScrollView } from './FormScrollView';
import { InitialsTile } from './TransferSteps';
import type { RecipientBook, RecipientRow } from '../services/recipient-book';

/**
 * The first step of both transfer journeys: account number, search, Recent and Saved.
 *
 * "To MonieNaija" and "To Banks" render this same view so they look and behave alike. The bank
 * journey adds its bank picker through `selector`; everything else is identical.
 */
const PREVIEW_ROWS = 3;

export function RecipientEntry({
  numberLabel,
  numberPlaceholder,
  numberTestID,
  number,
  onNumber,
  hint,
  searchPlaceholder,
  selector,
  status,
  book,
  onPick,
  describe,
  onViewRecent,
  onViewSaved,
  footer,
  notice,
}: {
  numberLabel: string;
  numberPlaceholder: string;
  numberTestID: string;
  number: string;
  onNumber: (digits: string) => void;
  hint: string;
  searchPlaceholder: string;
  selector?: React.ReactNode;
  /** Lookup progress or outcome. While it is shown, search and the lists step aside. */
  status?: React.ReactNode;
  book: Pick<RecipientBook, 'recent' | 'saved' | 'recentFailed' | 'savedFailed'>;
  onPick: (row: RecipientRow) => void;
  describe: (row: RecipientRow) => string;
  onViewRecent: () => void;
  onViewSaved: () => void;
  footer: React.ReactNode;
  notice?: React.ReactNode;
}) {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const matches = (row: RecipientRow) =>
    !needle ||
    row.name.toLowerCase().includes(needle) ||
    describe(row).toLowerCase().includes(needle) ||
    (row.number ?? row.last4).includes(needle);
  const sections = [
    { title: 'Recent', rows: book.recent, failed: book.recentFailed, onViewAll: onViewRecent },
    { title: 'Saved', rows: book.saved, failed: book.savedFailed, onViewAll: onViewSaved },
  ];
  return (
    <FormScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {notice}
      <View style={styles.field}>
        <Text style={styles.label}>{numberLabel}</Text>
        <View style={styles.inputRow}>
          <Feather name="user" size={18} color={theme.colors.board.green} accessible={false} />
          <TextInput
            testID={numberTestID}
            accessibilityLabel={numberLabel}
            style={styles.input}
            keyboardType="number-pad"
            maxLength={10}
            placeholder={numberPlaceholder}
            placeholderTextColor={theme.colors.neutral.slate}
            value={number}
            onChangeText={(text) => onNumber(text.replace(/\D/g, '').slice(0, 10))}
          />
        </View>
      </View>
      {selector}
      {status ?? (
        <>
          <Text style={styles.hint}>{hint}</Text>
          <View style={styles.searchRow}>
            <Feather name="search" size={18} color={theme.colors.neutral.slate} />
            <TextInput
              testID="recipient-search"
              accessibilityLabel="Search recipients"
              style={styles.input}
              placeholder={searchPlaceholder}
              placeholderTextColor={theme.colors.neutral.slate}
              value={search}
              onChangeText={setSearch}
            />
          </View>
          {sections.map((section) => {
            const rows = section.rows.filter(matches);
            const shown = needle ? rows : rows.slice(0, PREVIEW_ROWS);
            return (
              <View
                key={section.title}
                style={styles.section}
                testID={`${section.title.toLowerCase()}-section`}
              >
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle} accessibilityRole="header">
                    {section.title}
                  </Text>
                  {section.rows.length > 0 ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`View all ${section.title.toLowerCase()} recipients`}
                      onPress={section.onViewAll}
                      hitSlop={12}
                    >
                      <Text style={styles.viewAll}>View all</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                {shown.length > 0 ? (
                  <View style={styles.card}>
                    {shown.map((row, index) => (
                      <TouchableOpacity
                        key={row.key}
                        testID={row.key}
                        accessibilityRole="button"
                        accessibilityLabel={`${row.name}, ${describe(row)}`}
                        style={[styles.row, index > 0 && styles.rowDivider]}
                        onPress={() => onPick(row)}
                      >
                        <InitialsTile name={row.name} size={40} />
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowName} numberOfLines={1}>
                            {row.name}
                          </Text>
                          <Text style={styles.rowDetail} numberOfLines={1}>
                            {describe(row)}
                          </Text>
                        </View>
                        <Feather
                          name="chevron-right"
                          size={18}
                          color={theme.colors.board.greenDeep}
                        />
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.hint}>
                    {section.failed
                      ? `${section.title} recipients couldn’t be loaded.`
                      : needle && section.rows.length > 0
                        ? 'No matching recipients.'
                        : `No ${section.title.toLowerCase()} recipients yet.`}
                  </Text>
                )}
              </View>
            );
          })}
        </>
      )}
      <View style={styles.footer}>{footer}</View>
    </FormScrollView>
  );
}

/** Mint confirmation shown once an account has been found. */
export function FoundNotice({ title, body }: { title: string; body: string }) {
  return (
    <View style={[styles.notice, styles.found]} accessibilityLiveRegion="polite">
      <View style={styles.tick}>
        <Feather name="check" size={16} color={theme.colors.neutral.white} />
      </View>
      <View style={styles.rowCopy}>
        <Text style={styles.noticeTitle}>{title}</Text>
        <Text style={styles.hint}>{body}</Text>
      </View>
    </View>
  );
}

/** F03: the number definitely has no account here. */
export function NoMatchNotice({
  title,
  body,
  note,
  testID,
}: {
  title: string;
  body: string;
  note?: string;
  testID?: string;
}) {
  return (
    <>
      <View style={styles.noMatch} accessibilityRole="alert">
        <View style={styles.noMatchIcon}>
          <Feather name="search" size={24} color={theme.colors.board.orange} />
        </View>
        <Text style={styles.noMatchTitle} testID={testID}>
          {title}
        </Text>
        <Text style={[styles.hint, styles.centered]}>{body}</Text>
      </View>
      {note ? <Text style={styles.hint}>{note}</Text> : null}
    </>
  );
}

/** F07: the check itself failed, which says nothing about whether the account exists. */
export function UnavailableNotice({ testID }: { testID?: string }) {
  return (
    <>
      <View style={[styles.notice, styles.unavailable]} accessibilityRole="alert">
        <View style={styles.rowCopy}>
          <Text style={styles.noticeTitle} testID={testID}>
            We couldn’t check this account.
          </Text>
          <Text style={styles.hint}>Please try again before continuing.</Text>
        </View>
      </View>
      <Text style={styles.hint}>
        No recipient has been confirmed. This does not mean the account is unregistered.
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { flexGrow: 1, padding: 20, gap: 16 },
  field: { gap: 8 },
  label: { fontSize: 14, fontWeight: '700', color: theme.colors.board.ink },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    borderRadius: 14,
    paddingHorizontal: 16,
    backgroundColor: theme.colors.neutral.white,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 24,
    paddingHorizontal: 16,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    padding: 0,
    fontSize: 15,
    color: theme.colors.board.ink,
  },
  hint: { fontSize: 13, lineHeight: 19, color: theme.colors.neutral.slate },
  centered: { textAlign: 'center' },
  section: { gap: 10 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: theme.colors.board.ink },
  viewAll: { fontSize: 13, fontWeight: '700', color: theme.colors.board.greenDeep },
  card: {
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 16,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, minHeight: 64 },
  rowDivider: { borderTopWidth: 1, borderTopColor: theme.colors.board.hairline },
  rowCopy: { flex: 1, gap: 2 },
  rowName: { fontSize: 14, fontWeight: '700', color: theme.colors.board.ink },
  rowDetail: { fontSize: 12, color: theme.colors.neutral.slate },
  footer: { marginTop: 'auto', paddingTop: 12, gap: 10 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 16,
    padding: 16,
  },
  found: { backgroundColor: theme.colors.board.mint },
  unavailable: { backgroundColor: theme.colors.surface.mist },
  tick: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.green,
  },
  noticeTitle: { fontSize: 15, fontWeight: '700', color: theme.colors.board.ink },
  noMatch: {
    alignItems: 'center',
    gap: 12,
    padding: 24,
    borderRadius: 18,
    backgroundColor: theme.colors.board.tileWarm,
  },
  noMatchIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: theme.colors.board.orange,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noMatchTitle: {
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    color: theme.colors.board.ink,
  },
});
