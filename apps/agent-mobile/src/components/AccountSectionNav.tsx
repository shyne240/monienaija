import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { brand, theme } from '../theme';

/**
 * Jump list for the long Account page.
 *
 * The approved design splits Account into navigable parts — contact and receiving-number details,
 * security, services and limits, outlets and terminals, support and sign out. This renders that
 * structure as a horizontally scrolling row of section chips that scroll the SAME page to the
 * matching block.
 *
 * WHY NOT SEPARATE SCREENS: see the note in `AccountScreen`. Sections here cannot hide content,
 * cannot re-issue queries on tap, and cannot drift out of sync with their blocks, because there is
 * only one page and one set of cards. The user-visible outcome is what the design asks for —
 * a long page that is navigable in named parts rather than one undifferentiated scroll.
 *
 * Search is intentionally NOT offered here. There is nothing on this page to search that is not
 * already visible within two taps, and a search box that filters five sections would be a control
 * that looks like a feature without being one.
 */

export interface AccountSection {
  key: string;
  label: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
}

interface AccountSectionNavProps {
  sections: AccountSection[];
  onJump: (key: string) => void;
  /** Currently visible section, if the page tracks it. */
  activeKey?: string;
}

export const AccountSectionNav: React.FC<AccountSectionNavProps> = ({
  sections,
  onJump,
  activeKey,
}) => (
  <View style={styles.wrapper} testID="account-section-nav">
    <Text style={styles.heading}>Jump to</Text>
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      keyboardShouldPersistTaps="handled"
    >
      {sections.map((section) => {
        const isActive = section.key === activeKey;
        return (
          <Pressable
            key={section.key}
            testID={`account-section-${section.key}`}
            accessibilityRole="button"
            accessibilityLabel={section.label}
            onPress={() => onJump(section.key)}
            style={({ pressed }) => [
              styles.chip,
              isActive && styles.chipActive,
              pressed && styles.chipPressed,
            ]}
          >
            <MaterialCommunityIcons
              name={section.icon}
              size={16}
              color={isActive ? brand.green.main : brand.ink.muted}
            />
            <Text style={[styles.chipLabel, isActive && styles.chipLabelActive]}>
              {section.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  </View>
);

const styles = StyleSheet.create({
  wrapper: {
    /**
     * The nav sits OUTSIDE the ScrollView now, so it no longer inherits the page's own gutter from
     * `contentContainerStyle`. Without this the chips started hard against x=0 and the first one was
     * visually clipped at the left edge while the rest of the page stayed inset. The gutter is
     * carried here instead, and only on the horizontal axis: the vertical rhythm is still the page's.
     */
    paddingHorizontal: theme.spacing.xl,
    paddingTop: theme.spacing.md,
    backgroundColor: brand.surface.page,
    borderBottomWidth: 1,
    borderBottomColor: brand.border.base,
  },
  heading: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.muted,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: theme.spacing.sm,
  },
  row: {
    gap: theme.spacing.sm,
    paddingRight: theme.spacing.xl,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: brand.border.base,
    backgroundColor: brand.surface.page,
    /** Comfortable target on a horizontal strip. */
    minHeight: 40,
  },
  chipActive: {
    borderColor: brand.border.strong,
    backgroundColor: brand.green.wash,
  },
  chipPressed: {
    opacity: 0.7,
  },
  chipLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: brand.ink.body,
  },
  chipLabelActive: {
    color: brand.green.dark,
    fontWeight: theme.typography.weights.bold,
  },
});
