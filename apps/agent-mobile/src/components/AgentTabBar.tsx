import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { brand, theme } from '../theme';
import { focusRingStyle } from './focus-ring';
import type { FocusablePressableState } from './focus-ring';

/**
 * Approved Agent bottom navigation: Home · History · Support · Account.
 *
 * WHY A CUSTOM BAR RATHER THAN `@react-navigation/bottom-tabs`
 * The app ships only `native-stack` and the workspace has no `bottom-tabs` package installed. Adding
 * one would mean a new runtime dependency (and its own native linking) purely to draw four buttons.
 * This renders the same visual result from primitives already in use everywhere else, keeps the
 * bundle unchanged, and — importantly — lets the bar be driven by the EXISTING stack routes rather
 * than a second navigator, so every screen that already navigates to `Support`, `Account` or
 * `History` keeps working untouched.
 *
 * BEHAVIOUR IS ADDITIVE. Each tab performs `navigate(route)` on the current stack. Nothing is
 * remounted, no query cache is cleared, and no permission, capability or session logic changes —
 * the tab bar only offers a second way to reach screens that were already reachable.
 *
 * SAFE AREAS: the bar pads itself by the bottom inset so it clears the home indicator on devices
 * without hardware buttons, and it is positioned in normal flow (not absolutely) so long scroll
 * content can never be trapped underneath it. Screens render it as their last child.
 */

export type AgentTabKey = 'Home' | 'History' | 'Support' | 'Account';

interface TabDefinition {
  key: AgentTabKey;
  label: string;
  icon: keyof typeof Feather.glyphMap;
  activeIcon: keyof typeof Feather.glyphMap;
  testID: string;
}

const TABS: TabDefinition[] = [
  {
    key: 'Home',
    label: 'Home',
    icon: 'home',
    activeIcon: 'home',
    testID: 'tab-home',
  },
  {
    key: 'History',
    label: 'History',
    icon: 'clock',
    activeIcon: 'clock',
    testID: 'tab-history',
  },
  {
    key: 'Support',
    label: 'Support',
    icon: 'headphones',
    activeIcon: 'headphones',
    testID: 'tab-support',
  },
  {
    key: 'Account',
    label: 'Account',
    icon: 'user',
    activeIcon: 'user',
    testID: 'tab-account',
  },
];

interface AgentTabBarProps {
  /** Which tab is currently on screen. */
  active: AgentTabKey;
  /** Push the given route on the existing stack. */
  onNavigate: (key: AgentTabKey) => void;
  /**
   * When false the bar renders but its buttons are inert. Used on terminal/financial steps where
   * leaving the screen mid-authorization would be unsafe; those screens simply omit the bar, so
   * this exists only for screens that need to show position without offering exit.
   */
  interactive?: boolean;
}

export const AgentTabBar: React.FC<AgentTabBarProps> = ({
  active,
  onNavigate,
  interactive = true,
}) => {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, theme.spacing.sm) }]}
      testID="agent-tab-bar"
      accessibilityRole="tablist"
    >
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Pressable
            key={tab.key}
            testID={tab.testID}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: isActive, disabled: !interactive }}
            disabled={!interactive}
            onPress={() => onNavigate(tab.key)}
            style={(state: FocusablePressableState) => [
              styles.tab,
              isActive && styles.tabActive,
              state.pressed && interactive && styles.tabPressed,
              state.focused && interactive && focusRingStyle,
            ]}
          >
            <Feather
              name={isActive ? tab.activeIcon : tab.icon}
              size={21}
              color={isActive ? brand.green.main : brand.ink.muted}
            />
            <Text style={[styles.label, isActive && styles.labelActive]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: brand.surface.page,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: brand.border.base,
    paddingTop: theme.spacing.sm,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: theme.spacing.xs,
    /** Comfortable touch target even on small screens. */
    minHeight: 50,
    marginHorizontal: theme.spacing.sm,
    borderRadius: theme.radius.md,
  },
  tabActive: { backgroundColor: brand.green.wash },
  tabPressed: {
    opacity: 0.6,
  },
  label: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.medium,
    color: brand.ink.muted,
  },
  labelActive: {
    color: brand.green.main,
    fontWeight: theme.typography.weights.bold,
  },
});
