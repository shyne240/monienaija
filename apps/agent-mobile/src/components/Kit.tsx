import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { brand, theme } from '../theme';

/** The small pieces every approved Agent frame is built from, drawn once. */
export type Tone = 'mint' | 'cream' | 'peach';
export type LineIcon = keyof typeof Feather.glyphMap;

const FILL: Record<Tone, string> = {
  mint: brand.wash.mint,
  cream: brand.wash.cream,
  peach: brand.wash.peach,
};

/** "Ada Okafor" → "AO". */
export function initialsOf(name?: string | null): string {
  const words = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter((w) => /[A-Za-z]/.test(w));
  return words.length ? (words[0]![0]! + (words[1]?.[0] ?? '')).toUpperCase() : 'MN';
}

/** Agents and staff use the plain number, without the letters in front. */
export function plainNumber(reference?: string | null): string {
  const value = reference ?? '';
  return /^[A-Z]{2,4}-?\d{5,}$/i.test(value) ? value.replace(/^\D+/, '') : value;
}

/** A status code from the server as a word. */
export function statusWord(status?: string | null): string {
  if (!status) return '—';
  const word = status.replaceAll('_', ' ').toLowerCase();
  return word[0]!.toUpperCase() + word.slice(1);
}

export const Notice: React.FC<{
  title: string;
  children?: React.ReactNode;
  tone?: Tone;
  icon?: LineIcon;
  testID?: string;
}> = ({ title, children, tone = 'mint', icon = 'info', testID }) => (
  <View style={[styles.notice, { backgroundColor: FILL[tone] }]} testID={testID}>
    <Feather name={icon} size={18} color={brand.green.main} style={styles.noticeIcon} />
    <View style={styles.fill}>
      <Text style={styles.noticeTitle}>{title}</Text>
      {typeof children === 'string' ? <Text style={styles.noticeBody}>{children}</Text> : children}
    </View>
  </View>
);

/** The green strip with a person's initials, name and one line about them. */
export const PersonCard: React.FC<{
  name: string;
  detail?: string;
  testID?: string;
  nameTestID?: string;
  children?: React.ReactNode;
}> = ({ name, detail, testID, nameTestID, children }) => (
  <View style={styles.person} testID={testID}>
    <View
      style={styles.initials}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={styles.initialsText}>{initialsOf(name)}</Text>
    </View>
    <View style={styles.fill}>
      <Text style={styles.personName} testID={nameTestID}>
        {name}
      </Text>
      {!!detail && <Text style={styles.personDetail}>{detail}</Text>}
      {children}
    </View>
  </View>
);

/** A line-icon in a soft square, used in lists. */
export const IconTile: React.FC<{ icon: LineIcon; tone?: Tone }> = ({ icon, tone = 'mint' }) => (
  <View style={[styles.iconTile, { backgroundColor: FILL[tone] }]}>
    <Feather name={icon} size={18} color={brand.green.main} />
  </View>
);

export const MenuRow: React.FC<{
  icon: LineIcon;
  title: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
  first?: boolean;
  label?: string;
  children?: React.ReactNode;
}> = ({ icon, title, detail, onPress, testID, first, label, children }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label ?? title}
    onPress={onPress}
    testID={testID}
    style={({ pressed }) => [styles.menuRow, !first && styles.menuRule, pressed && styles.pressed]}
  >
    <IconTile icon={icon} />
    <View style={styles.fill}>
      <Text style={styles.menuTitle}>{title}</Text>
      {!!detail && <Text style={styles.menuDetail}>{detail}</Text>}
    </View>
    {children}
    <Feather name="chevron-right" size={20} color={brand.green.main} />
  </Pressable>
);

/** Label on the left, value on the right, with a line between rows. */
export const Rows: React.FC<{
  rows: Array<{ label: string; value: string; testID?: string } | null | false>;
  testID?: string;
}> = ({ rows, testID }) => (
  <View style={styles.rows} testID={testID}>
    {rows
      .filter((row): row is { label: string; value: string; testID?: string } => !!row)
      .map((row, index) => (
        <View key={row.label} style={[styles.rowsItem, index > 0 && styles.menuRule]}>
          <Text style={styles.rowsLabel}>{row.label}</Text>
          <Text style={styles.rowsValue} testID={row.testID} selectable>
            {row.value}
          </Text>
        </View>
      ))}
  </View>
);

/** The big centred result panel: icon, one line, a short sentence and, when there is one, the amount. */
export const Hero: React.FC<{
  icon: LineIcon;
  title: string;
  tone?: Tone;
  testID?: string;
  titleTestID?: string;
  amount?: string;
  amountTestID?: string;
  children?: React.ReactNode;
}> = ({ icon, title, tone = 'mint', testID, titleTestID, amount, amountTestID, children }) => (
  <View style={[styles.hero, { backgroundColor: FILL[tone] }]} testID={testID}>
    <View
      style={styles.heroIcon}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Feather name={icon} size={26} color={brand.green.main} />
    </View>
    <Text style={styles.heroTitle} accessibilityRole="header" testID={titleTestID}>
      {title}
    </Text>
    {typeof children === 'string' ? <Text style={styles.heroBody}>{children}</Text> : children}
    {!!amount && (
      <Text style={styles.heroAmount} testID={amountTestID}>
        {amount}
      </Text>
    )}
  </View>
);

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  notice: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
  },
  noticeIcon: { marginTop: 1 },
  noticeTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  noticeBody: {
    marginTop: 3,
    fontSize: theme.typography.sizes.xs,
    lineHeight: 17,
    color: brand.ink.body,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: brand.wash.mint,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
  },
  initials: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: brand.wash.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialsText: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  personName: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  personDetail: { marginTop: 2, fontSize: theme.typography.sizes.xs, color: brand.ink.body },
  iconTile: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    minHeight: 64,
    paddingVertical: theme.spacing.md,
  },
  menuRule: { borderTopWidth: 1, borderTopColor: brand.surface.tileBorder },
  menuTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  menuDetail: { marginTop: 3, fontSize: theme.typography.sizes.xs, color: brand.ink.muted },
  pressed: { opacity: 0.7 },
  rows: {
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.spacing.lg,
  },
  rowsItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.md,
  },
  rowsLabel: { flexShrink: 1, fontSize: theme.typography.sizes.sm, color: brand.ink.muted },
  rowsValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  hero: {
    alignItems: 'center',
    borderRadius: theme.radius.xl,
    paddingVertical: theme.spacing.xl,
    paddingHorizontal: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  heroIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#CDEEDC',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.xs,
  },
  heroTitle: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
  },
  heroAmount: {
    fontSize: 30,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  heroBody: {
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
    color: brand.ink.body,
    textAlign: 'center',
  },
});
