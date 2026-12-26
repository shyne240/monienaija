import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';

import { theme } from '../theme';

/**
 * The Agent App's page chrome for secondary (stacked) screens.
 *
 * DESIGN — replaces the old forest-green native stack header with the approved Customer App
 * treatment: a white bar on the cream page, a hairline bottom rule, ink-coloured title, and a
 * round back affordance. This is deliberately a component rather than a navigator
 * `screenOptions` change: the navigator header is drawn by `@react-navigation/native-stack`,
 * which gives no way to place the back control in a bounded circle or to drop the coloured bar
 * on some screens only.
 *
 * AGENT-SPECIFIC BEHAVIOUR IS UNCHANGED: the titles, the back semantics and which screens may
 * be backed out of are exactly what the navigator already declared. Only the visual treatment of
 * the bar is different.
 */
export interface ScreenHeaderProps {
  title: string;
  /** Hide the back affordance for terminal steps (mirrors the navigator's headerBackVisible:false). */
  showBack?: boolean;
  /** Optional right-hand slot, e.g. a Help action. */
  right?: React.ReactNode;
  testID?: string;
}

export const ScreenHeader: React.FC<ScreenHeaderProps> = ({
  title,
  showBack = true,
  right,
  testID,
}) => {
  const navigation = useNavigation();
  const canGoBack = showBack && (navigation as { canGoBack?: () => boolean }).canGoBack?.();

  return (
    <View style={styles.bar} testID={testID}>
      <View style={styles.side}>
        {canGoBack ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => (navigation as { goBack: () => void }).goBack()}
            style={styles.backButton}
            activeOpacity={0.7}
            hitSlop={8}
          >
            <Text style={styles.backGlyph}>{'\u2190'}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={[styles.side, styles.sideRight]}>{right}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    backgroundColor: theme.brand.surface.page,
    borderBottomWidth: 1,
    borderBottomColor: theme.brand.surface.tileBorder,
  },
  side: { width: 44, alignItems: 'flex-start' },
  sideRight: { alignItems: 'flex-end' },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.brand.surface.tile,
  },
  backGlyph: {
    fontSize: 18,
    lineHeight: Platform.OS === 'web' ? 20 : 22,
    color: theme.brand.ink.strong,
    fontWeight: theme.typography.weights.bold,
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.brand.ink.strong,
  },
  page: { flex: 1, backgroundColor: theme.brand.surface.page },
  body: { flex: 1 },
});

/**
 * Page scaffold for stacked screens: header + cream body. Screens keep their own ScrollView or
 * form; only the surrounding surfaces come from here, so business behaviour is untouched.
 */
export interface ScreenScaffoldProps {
  title: string;
  showBack?: boolean;
  right?: React.ReactNode;
  children: React.ReactNode;
  testID?: string;
}

export const ScreenScaffold: React.FC<ScreenScaffoldProps> = ({
  title,
  showBack = true,
  right,
  children,
  testID,
}) => (
  <View style={styles.page} testID={testID}>
    <ScreenHeader title={title} showBack={showBack} right={right} />
    <View style={styles.body}>{children}</View>
  </View>
);
