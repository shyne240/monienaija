import React from 'react';
import type { TouchableOpacityProps } from 'react-native';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity } from 'react-native';

import { theme } from '../theme';

/**
 * Shared primary/secondary action control.
 *
 * DESIGN — matches the approved Customer App action language: a pill radius, the solid brand
 * green fill from the approved Home/Sign-In boards rather than the older forest `primary.main`,
 * and the same weight/size ramp. The `variant`/`size` API is unchanged so no caller breaks.
 */
const { brand } = theme;

interface ButtonProps extends TouchableOpacityProps {
  label: string;
  variant?: 'primary' | 'secondary' | 'outline' | 'text';
  size?: 'small' | 'medium' | 'large';
  loading?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  label,
  variant = 'primary',
  size = 'medium',
  loading = false,
  disabled,
  style,
  ...props
}) => {
  const isButtonDisabled = disabled || loading;

  const buttonStyles = [
    styles.base,
    styles[variant],
    styles[size],
    isButtonDisabled && styles.disabled,
    style,
  ];

  const textStyles = [
    styles.textBase,
    styles[`${variant}Text`],
    styles[`${size}Text`],
    isButtonDisabled && styles.disabledText,
  ];

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      disabled={isButtonDisabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: isButtonDisabled, busy: loading }}
      style={buttonStyles}
      {...props}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={
            variant === 'outline' || variant === 'text'
              ? brand.green.main
              : theme.colors.neutral.white
          }
        />
      ) : (
        <Text style={textStyles}>{label}</Text>
      )}
    </TouchableOpacity>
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
  primary: {
    backgroundColor: brand.green.main,
  },
  secondary: {
    backgroundColor: theme.colors.secondary.main,
  },
  outline: {
    backgroundColor: 'transparent',
    borderColor: brand.border.base,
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
  disabled: {
    backgroundColor: theme.colors.neutral.lightGray,
    borderColor: 'transparent',
  },
  textBase: {
    fontFamily: 'System',
    fontWeight: theme.typography.weights.bold,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  primaryText: {
    color: theme.colors.neutral.white,
  },
  secondaryText: {
    color: theme.colors.primary.dark,
  },
  outlineText: {
    color: brand.ink.strong,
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
    color: theme.colors.neutral.gray,
  },
});
