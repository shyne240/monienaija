import React from 'react';
import type { TextInputProps } from 'react-native';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';

/**
 * Shared text field.
 *
 * DESIGN — approved board field language: 1px hairline border, 12px radius, white fill,
 * and brand-green border on focus. Label/error/helper contract unchanged.
 *
 * ACCESSIBILITY — the visual label is programmatically associated with the field:
 * `accessibilityLabel` is derived from `label` when the caller does not supply one,
 * the label Text carries a nativeID referenced by `accessibilityLabelledBy`
 * (Android) / `aria-labelledby` (web), and error/helper text is linked via
 * `aria-describedby` + `aria-invalid` on web and `accessibilityHint` on native.
 * The ref forwards to the underlying TextInput so screens can move focus
 * (return-key "next" chaining, focus-first-invalid-field on submit errors).
 */
const { brand } = theme;

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  helperText?: string;
  prefix?: string;
  /** Line icon at the start of the field, as on the approved frames. */
  icon?: keyof typeof Feather.glyphMap;
  /** Puts the show/hide eye inside a secret field. */
  secret?: { shown: boolean; onToggle: () => void; name: string; testID?: string };
}

export const Input = React.forwardRef<TextInput, InputProps>(function Input(
  { label, error, helperText, prefix, icon, secret, style, onFocus, onBlur, multiline, ...props },
  ref,
) {
  const [isFocused, setIsFocused] = React.useState(false);
  // useId contains ':' which is awkward in DOM ids; strip non-word characters.
  const baseId = React.useId().replace(/[^A-Za-z0-9_-]/g, '');
  const labelId = `${baseId}-label`;
  const descriptionId = `${baseId}-description`;
  const description = error ?? helperText;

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

  // Web-only ARIA wiring (RN types do not declare aria-describedby/aria-invalid;
  // React Native Web maps them to the DOM, native drops unknown props).
  const webAriaProps = {
    ...(label ? { 'aria-labelledby': labelId } : null),
    ...(description ? { 'aria-describedby': descriptionId } : null),
    ...(error ? { 'aria-invalid': true } : null),
  } as Record<string, unknown>;

  return (
    <View style={styles.container}>
      {label && (
        <Text style={styles.label} nativeID={labelId}>
          {label}
        </Text>
      )}
      <View
        style={[
          styles.inputContainer,
          multiline && styles.inputContainerMultiline,
          isFocused && styles.focused,
          !!error && styles.errorInput,
        ]}
      >
        {!!icon && <Feather name={icon} size={18} color={brand.green.main} style={styles.icon} />}
        {!!prefix && (
          <Text style={styles.prefix} accessibilityElementsHidden importantForAccessibility="no">
            {prefix}
          </Text>
        )}
        <TextInput
          ref={ref}
          placeholderTextColor={brand.ink.muted}
          style={[styles.input, multiline && styles.inputMultiline, style]}
          onFocus={handleFocus}
          onBlur={handleBlur}
          multiline={multiline}
          accessibilityLabel={props.accessibilityLabel ?? label}
          accessibilityLabelledBy={label ? labelId : undefined}
          accessibilityHint={props.accessibilityHint ?? description}
          {...webAriaProps}
          {...props}
          {...(secret ? { secureTextEntry: !secret.shown } : null)}
        />
        {!!secret && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${secret.shown ? 'Hide' : 'Show'} ${secret.name}`}
            accessibilityState={{ selected: secret.shown }}
            testID={secret.testID}
            onPress={secret.onToggle}
            hitSlop={6}
            style={styles.eye}
          >
            <Feather name={secret.shown ? 'eye-off' : 'eye'} size={19} color={brand.green.main} />
          </Pressable>
        )}
      </View>
      {error ? (
        <Text style={styles.errorText} nativeID={descriptionId} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : helperText ? (
        <Text style={styles.helperText} nativeID={descriptionId}>
          {helperText}
        </Text>
      ) : null}
    </View>
  );
});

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
    backgroundColor: '#FBFDFC',
    paddingHorizontal: theme.spacing.md,
    height: 52,
  },
  icon: { marginRight: theme.spacing.sm },
  eye: { width: 40, height: 44, alignItems: 'flex-end', justifyContent: 'center' },
  prefix: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.muted,
    marginRight: theme.spacing.sm,
  },
  input: {
    flex: 1,
    height: '100%',
    color: brand.ink.strong,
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
    color: brand.ink.muted,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.xs,
  },
});
