import React from 'react';
import { StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  helperText?: string;
  leadingIcon?: keyof typeof Feather.glyphMap;
}

export const Input = React.forwardRef<TextInput, InputProps>(function Input(
  {
    label,
    error,
    helperText,
    leadingIcon,
    style,
    onFocus,
    onBlur,
    accessibilityLabel,
    accessibilityHint,
    ...props
  },
  ref,
) {
  const [isFocused, setIsFocused] = React.useState(false);

  const handleFocus = (e: any) => {
    setIsFocused(true);
    if (onFocus) {
      onFocus(e);
    }
  };

  const handleBlur = (e: any) => {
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
          isFocused && styles.focused,
          !!error && styles.errorInput,
          !!props.multiline && styles.inputContainerMultiline,
        ]}
      >
        {leadingIcon ? (
          <Feather
            name={leadingIcon}
            size={18}
            color={theme.colors.board.green}
            style={styles.leadingIcon}
            accessible={false}
          />
        ) : null}
        <TextInput
          ref={ref}
          placeholderTextColor={theme.colors.neutral.gray}
          style={[styles.input, style]}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityHint={accessibilityHint ?? error ?? helperText}
          onFocus={handleFocus}
          onBlur={handleBlur}
          {...props}
        />
      </View>
      {error ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {error}
        </Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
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
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    backgroundColor: theme.colors.neutral.white,
    paddingHorizontal: theme.spacing.md,
    height: 50,
  },
  // A fixed-height centered container would clip and visually overlap the field's own
  // label/placeholder when the input is multiline (the taller input spills upward).
  inputContainerMultiline: {
    height: 'auto',
    minHeight: 50,
    alignItems: 'flex-start',
    paddingVertical: theme.spacing.sm,
  },
  leadingIcon: { marginRight: theme.spacing.sm },
  input: {
    flex: 1,
    height: '100%',
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.base,
    padding: 0,
  },
  focused: {
    borderColor: theme.colors.board.green,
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
