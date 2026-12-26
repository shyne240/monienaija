import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { theme } from '../theme';

/**
 * Shared amount field — board language: white fill, hairline brand border,
 * 12px radius, brand-green ₦ and focus border, large semibold numerals.
 * The visual label is programmatically associated (derived accessibilityLabel,
 * labelledby/describedby ids, aria-invalid on web) and the ref forwards to the
 * TextInput for focus-on-error / return-key chaining from screens.
 */
const { brand } = theme;

interface AmountInputProps {
  label?: string;
  value: string; // The decimal value as a string (e.g. "1500.50")
  onChangeValue: (value: string, amountMinor: number) => void;
  error?: string;
  currencySymbol?: string;
  /** Optional testID forwarded to the underlying text input (used by screen tests). */
  inputTestID?: string;
  /** Overrides the accessibility label derived from `label`. */
  accessibilityLabel?: string;
}

export const AmountInput = React.forwardRef<TextInput, AmountInputProps>(function AmountInput(
  {
    label = 'Amount',
    value,
    onChangeValue,
    error,
    currencySymbol = '₦',
    inputTestID,
    accessibilityLabel,
  },
  ref,
) {
  const [isFocused, setIsFocused] = React.useState(false);
  const baseId = React.useId().replace(/[^A-Za-z0-9_-]/g, '');
  const labelId = `${baseId}-label`;
  const errorId = `${baseId}-error`;

  const handleChangeText = (text: string) => {
    // Only allow digits and a single decimal point
    const sanitized = text.replace(/[^0-9.]/g, '');
    const parts = sanitized.split('.');

    // Prevent multiple decimals
    let finalValue = sanitized;
    if (parts.length > 2) {
      finalValue = `${parts[0]}.${parts.slice(1).join('')}`;
    }

    // Limit decimal places to 2 (kobo)
    if (parts[1] && parts[1].length > 2) {
      finalValue = `${parts[0]}.${parts[1].slice(0, 2)}`;
    }

    // Calculate minor units (kobo)
    const floatVal = parseFloat(finalValue);
    const amountMinor = isNaN(floatVal) ? 0 : Math.round(floatVal * 100);

    onChangeValue(finalValue, amountMinor);
  };

  // Web-only ARIA wiring (see Input): RN Web maps these to the DOM.
  const webAriaProps = {
    ...(label ? { 'aria-labelledby': labelId } : null),
    ...(error ? { 'aria-describedby': errorId, 'aria-invalid': true } : null),
  } as Record<string, unknown>;

  return (
    <View style={styles.container}>
      {label && (
        <Text style={styles.label} nativeID={labelId}>
          {label}
        </Text>
      )}
      <View
        style={[styles.inputContainer, isFocused && styles.focused, !!error && styles.errorInput]}
      >
        <Text
          style={styles.currencySymbol}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {currencySymbol}
        </Text>
        <TextInput
          ref={ref}
          keyboardType="decimal-pad"
          placeholder="0.00"
          placeholderTextColor={brand.ink.muted}
          style={styles.input}
          value={value}
          onChangeText={handleChangeText}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          testID={inputTestID}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityLabelledBy={label ? labelId : undefined}
          accessibilityHint={error}
          {...webAriaProps}
        />
      </View>
      {error && (
        <Text style={styles.errorText} nativeID={errorId} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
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
    backgroundColor: brand.surface.page,
    paddingHorizontal: theme.spacing.md,
    height: 56,
  },
  currencySymbol: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.green.main,
    marginRight: theme.spacing.sm,
  },
  input: {
    flex: 1,
    height: '100%',
    color: brand.ink.strong,
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.semibold,
    padding: 0,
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
});
