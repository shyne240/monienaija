import React from 'react';
import type { PressableProps } from 'react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';
import { focusRingStyle } from './focus-ring';
import type { FocusablePressableState } from './focus-ring';

/**
 * Shared primary/secondary action control.
 *
 * DESIGN — approved board language: pill radius, solid brand-green primary,
 * outlined secondary with green text + green border (Open receipt / Share
 * instructions / Sign out on the boards), mint-wash secondary, and neutral
 * brand-tile disabled state. Pressable (not TouchableOpacity) so keyboard
 * focus on web gets a visible ring via the `focused` style state; native
 * touch feedback is pressed-opacity, as before. The `variant`/`size` API is
 * unchanged so no caller breaks.
 */
const { brand } = theme;

interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  variant?: 'primary' | 'secondary' | 'outline' | 'text';
  size?: 'small' | 'medium' | 'large';
  loading?: boolean;
  /** Line icon before the label. */
  icon?: keyof typeof Feather.glyphMap;
  style?: PressableProps['style'];
}

export const Button: React.FC<ButtonProps> = ({
  label,
  variant = 'primary',
  size = 'medium',
  loading = false,
  disabled,
  icon,
  style,
  ...props
}) => {
  const isButtonDisabled = disabled || loading;
  const isFlat = variant === 'outline' || variant === 'text';

  const textStyles = [
    styles.textBase,
    styles[`${variant}Text`],
    styles[`${size}Text`],
    isButtonDisabled && styles.disabledText,
  ];

  return (
    <Pressable
      disabled={isButtonDisabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: isButtonDisabled, busy: loading }}
      style={(state: FocusablePressableState) => [
        styles.base,
        styles[variant],
        styles[size],
        isButtonDisabled && (isFlat ? styles.disabledFlat : styles.disabled),
        state.pressed && !isButtonDisabled && styles.pressed,
        state.focused && !isButtonDisabled && focusRingStyle,
        typeof style === 'function' ? style(state) : style,
      ]}
      {...props}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={isFlat || variant === 'secondary' ? brand.green.main : brand.surface.page}
        />
      ) : (
        <>
          {icon && (
            <Feather
              name={icon}
              size={18}
              style={styles.icon}
              color={
                isButtonDisabled
                  ? brand.ink.muted
                  : variant === 'primary'
                    ? brand.surface.page
                    : brand.green.main
              }
            />
          )}
          <Text style={textStyles}>{label}</Text>
        </>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    borderRadius: theme.radius.pill,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
    minHeight: 48,
  },
  icon: { marginRight: theme.spacing.sm },
  primary: {
    backgroundColor: brand.green.main,
  },
  secondary: {
    backgroundColor: brand.wash.mint,
    borderColor: brand.green.hairline,
  },
  outline: {
    backgroundColor: 'transparent',
    borderColor: brand.green.main,
  },
  text: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
  },
  small: {
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    minHeight: 40,
  },
  medium: {
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
  },
  large: {
    paddingVertical: theme.spacing.lg,
    paddingHorizontal: theme.spacing.xl,
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    backgroundColor: brand.surface.tile,
    borderColor: brand.surface.tileBorder,
  },
  disabledFlat: {
    backgroundColor: 'transparent',
    borderColor: brand.border.base,
  },
  textBase: {
    fontFamily: 'System',
    fontWeight: theme.typography.weights.bold,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  primaryText: {
    color: brand.surface.page,
  },
  secondaryText: {
    color: brand.green.dark,
  },
  outlineText: {
    color: brand.green.main,
  },
  textText: {
    color: brand.green.main,
  },
  smallText: {
    fontSize: theme.typography.sizes.sm,
  },
  mediumText: {
    fontSize: theme.typography.sizes.base,
  },
  largeText: {
    fontSize: theme.typography.sizes.md,
  },
  disabledText: {
    color: brand.ink.muted,
  },
});
