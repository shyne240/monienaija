import React from 'react';
import type { TextInputProps } from 'react-native';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { theme } from '../theme';

/**
 * Shared text field.
 *
 * DESIGN — approved Customer App field language: 1px hairline border, 12px radius, white fill
 * on the cream page, and brand-green border on focus. Label/error/helper contract unchanged.
 */
const { brand } = theme;

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  helperText?: string;
  prefix?: string;
}

export const Input: React.FC<InputProps> = ({
  label,
  error,
  helperText,
  prefix,
  style,
  onFocus,
  onBlur,
  multiline,
  ...props
}) => {
  const [isFocused, setIsFocused] = React.useState(false);

  // Typed from TextInputProps rather than `any`: these handlers are forwarded straight to the
  // caller's onFocus/onBlur, so an untyped value silently widened their signatures too.
  type FocusEvent = Parameters<NonNullable<TextInputProps['onFocus']>>[0];

  const handleFocus = (e: FocusEvent) => {
    setIsFocused(true);
    if (onFocus) {
      onFocus(e);
    }
  };

  const handleBlur = (e: FocusEvent) => {
    setIsFocused(false);
    if (onBlur) {
      onBlur(e);
    }
  };

  return (
    <View style={styles.container}>
      {label && <Text style={styles.label}>{label}</Text>}
      <View
        style={[
          styles.inputContainer,
          multiline && styles.inputContainerMultiline,
          isFocused && styles.focused,
          !!error && styles.errorInput,
        ]}
      >
        {!!prefix && (
          <Text style={styles.prefix} accessibilityElementsHidden importantForAccessibility="no">
            {prefix}
          </Text>
        )}
        <TextInput
          placeholderTextColor={theme.colors.neutral.gray}
          style={[styles.input, multiline && styles.inputMultiline, style]}
          onFocus={handleFocus}
          onBlur={handleBlur}
          multiline={multiline}
          {...props}
        />
      </View>
      {error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: theme.spacing.lg,
    width: '100%',
  },
  label: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    marginBottom: theme.spacing.xs,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.md,
    backgroundColor: brand.surface.page,
    paddingHorizontal: theme.spacing.md,
    height: 52,
  },
  prefix: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.muted,
    marginRight: theme.spacing.sm,
  },
  input: {
    flex: 1,
    height: '100%',
    color: theme.colors.neutral.black,
    fontSize: theme.typography.sizes.base,
    padding: 0,
  },
  /**
   * Multiline fields must grow with their content. The single-line field is a fixed 52px control;
   * forcing that height on a textarea makes the taller <TextInput> overflow *upwards* and paint
   * over its own label (seen on Support Description and Reply). Multiline therefore drops the
   * fixed height in favour of a min-height plus the caller's own min-height/textAlignVertical.
   */
  inputContainerMultiline: {
    height: 'auto',
    minHeight: 52,
    alignItems: 'stretch',
    paddingVertical: theme.spacing.sm,
  },
  inputMultiline: {
    height: 'auto',
    minHeight: 48,
  },
  focused: {
    borderColor: brand.green.main,
    borderWidth: 1.5,
  },
  errorInput: {
    borderColor: theme.colors.feedback.error,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.xs,
  },
  helperText: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.xs,
  },
});
