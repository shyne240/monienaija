import React from 'react';
import type { ViewProps } from 'react-native';
import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';

/**
 * Surface container.
 *
 * DESIGN — approved Customer App card: 16px radius with a hairline outline, and no drop shadow
 * on the elevated variant (the approved boards sit cards flat on the cream page and separate
 * them with a border, not a shadow). Elevation is kept only as a 1px outline so the depth cue
 * survives on both platforms.
 */
const { brand } = theme;

interface CardProps extends ViewProps {
  variant?: 'elevated' | 'outlined' | 'flat';
}

export const Card: React.FC<CardProps> = ({ children, variant = 'elevated', style, ...props }) => {
  return (
    <View style={[styles.card, styles[variant], style]} {...props}>
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
    backgroundColor: brand.surface.page,
    borderWidth: 1,
    borderColor: brand.surface.tileBorder,
  },
  elevated: {
    borderColor: brand.surface.tileBorder,
  },
  outlined: {
    borderColor: brand.surface.tileBorder,
    backgroundColor: brand.surface.page,
  },
  flat: {
    backgroundColor: brand.surface.tile,
    borderColor: 'transparent',
  },
});
