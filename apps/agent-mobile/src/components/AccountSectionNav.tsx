import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { brand, theme } from '../theme';
import { focusRingStyle } from './focus-ring';
import type { FocusablePressableState } from './focus-ring';

/**
 * Navigation bar for the Account area.
 *
 * REVISION NOTE — this component previously rendered a "jump list" that scrolled the one long
 * Account page to an inline block, and its comment argued that the design's separate screens could
 * not "hide content" or "drift out of sync". That reasoning was wrong, and it is why the approved
 * A081/A082/A083 screens were not built.
 *
 * The prohibition in the brief was against inventing another visual direction, not against
 * implementing approved information architecture. A jump list supplements navigation; it does not
 * replace the approved screens. So this bar now routes to real screens:
 *
 *   A081 Contact details      -> AccountContactDetails   (AgentContactCard + receiving number)
 *   A082 Services & limits    -> AccountServicesLimits   (CapabilitiesList + LimitsSummary)
 *   A083 Outlets & terminals  -> AccountOutletsTerminals (shared outlet/terminal rows)
 *   Support                   -> Support
 *
 * Two chips still scroll this page, deliberately, because the design does not draw them as screens:
 * the profile/security block (A062 renders it on the account overview itself) and sign out (a
 * control, not a destination).
 *
 * Nothing is hidden by the split: every card that used to render inline still renders, either here
 * or on the sub-screen that now owns it, from the SAME component implementation.
 *
 * Search is intentionally NOT offered here. There is nothing in this area to search that is not
 * already visible within two taps, and a search box that filters four destinations would be a
 * control that looks like a feature without being one.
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
            style={(state: FocusablePressableState) => [
              styles.chip,
              isActive && styles.chipActive,
              state.pressed && styles.chipPressed,
              state.focused && focusRingStyle,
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
