import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableOpacityProps,
} from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';

interface ButtonProps extends TouchableOpacityProps {
  label: string;
  variant?: 'primary' | 'secondary' | 'outline' | 'text' | 'mint' | 'accent';
  size?: 'small' | 'medium' | 'large';
  loading?: boolean;
  /** Board buttons pair their label with a leading line icon. */
  icon?: keyof typeof Feather.glyphMap;
}

const ICON_COLOR: Record<string, string> = {
  primary: '#FFFFFF',
  secondary: '#032B14',
  outline: theme.colors.board.green,
  text: theme.colors.board.green,
  mint: theme.colors.board.greenDeep,
  accent: '#FFFFFF',
};

export const Button: React.FC<ButtonProps> = ({
  label,
  variant = 'primary',
  size = 'medium',
  loading = false,
  disabled,
  icon,
  style,
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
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

  const spinnerColor =
    variant === 'outline' || variant === 'text'
      ? theme.colors.board.green
      : variant === 'mint'
        ? theme.colors.board.green
        : theme.colors.neutral.white;

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      disabled={isButtonDisabled}
      style={buttonStyles}
      accessibilityRole={accessibilityRole ?? 'button'}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{
        disabled: !!isButtonDisabled,
        busy: !!loading,
        ...accessibilityState,
      }}
      {...props}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : (
        <>
          {icon ? (
            <Feather
              name={icon}
              size={size === 'large' ? 19 : 17}
              color={
                isButtonDisabled
                  ? theme.colors.neutral.gray
                  : (ICON_COLOR[variant] ?? theme.colors.neutral.white)
              }
              style={styles.icon}
            />
          ) : null}
          <Text style={textStyles}>{label}</Text>
        </>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  base: {
    // Approved boards use fully rounded, pill-shaped buttons everywhere.
    borderRadius: 999,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
    minHeight: 44,
  },
  primary: {
    backgroundColor: theme.colors.board.green,
  },
  secondary: {
    backgroundColor: theme.colors.secondary.main,
  },
  outline: {
    backgroundColor: 'transparent',
    borderColor: theme.colors.board.green,
  },
  text: {
    backgroundColor: 'transparent',
  },
  /** Pale mint surface with green ink — board "Receipt", "Download", "Get help" (track). */
  mint: {
    backgroundColor: theme.colors.board.mint,
  },
  /** Vivid orange with white ink — board "Share" and "Verify code". */
  accent: {
    backgroundColor: theme.colors.board.orange,
  },
  small: {
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  medium: {
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
  },
  large: {
    paddingVertical: theme.spacing.lg + 2,
    paddingHorizontal: theme.spacing.xl,
  },
  disabled: {
    backgroundColor: theme.colors.neutral.lightGray,
    borderColor: 'transparent',
  },
  textBase: {
    fontFamily: 'System',
    fontWeight: theme.typography.weights.semibold,
    textAlign: 'center',
  },
  icon: {
    marginRight: theme.spacing.sm,
  },
  primaryText: {
    color: theme.colors.neutral.white,
  },
  secondaryText: {
    color: theme.colors.primary.dark,
  },
  outlineText: {
    color: theme.colors.board.green,
  },
  textText: {
    color: theme.colors.board.green,
  },
  mintText: {
    color: theme.colors.board.greenDeep,
  },
  accentText: {
    color: theme.colors.neutral.white,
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
