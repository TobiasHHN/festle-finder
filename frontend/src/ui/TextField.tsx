import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { MIN_TOUCH_TARGET, colors, focusRing, radii, spacing, typography } from '../features/map/theme';

export interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  error?: string;
  hint?: string;
  multiline?: boolean;
  maxLength?: number;
  placeholder?: string;
  keyboardType?: TextInputProps['keyboardType'];
  inputMode?: TextInputProps['inputMode'];
  autoComplete?: TextInputProps['autoComplete'];
  secureTextEntry?: boolean;
  editable?: boolean;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  spellCheck?: boolean;
  /** Web form field name. */
  name?: string;
  testID?: string;
}

/** Labelled input; error text is linked via aria-describedby. Ref focuses the input (first invalid field). */
export const TextField = forwardRef<React.ComponentRef<typeof TextInput>, TextFieldProps>(function TextField(
  { label, value, onChangeText, error, hint, multiline, maxLength, placeholder, keyboardType, inputMode, autoComplete, secureTextEntry, editable = true, autoCapitalize, spellCheck, name, testID },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const inner = useRef<React.ComponentRef<typeof TextInput>>(null);
  useImperativeHandle(ref, () => inner.current as React.ComponentRef<typeof TextInput>);
  const base = testID ?? label;
  const errorId = `${base}-error`;
  return (
    <View style={styles.wrap}>
      <Text style={styles.label} nativeID={`${base}-label`} onPress={() => inner.current?.focus()}>
        {label}
      </Text>
      <TextInput
        ref={inner}
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        accessibilityLabel={label}
        aria-labelledby={`${base}-label`}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        multiline={multiline}
        maxLength={maxLength}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        inputMode={inputMode}
        autoComplete={autoComplete}
        secureTextEntry={secureTextEntry}
        editable={editable}
        autoCapitalize={autoCapitalize}
        spellCheck={spellCheck}
        {...(name ? ({ name } as object) : {})}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.input,
          multiline && styles.multiline,
          focused && styles.focused,
          !!error && styles.invalid,
          !editable && styles.disabled,
          focusRing(focused),
        ]}
      />
      <View style={styles.footer}>
        <View style={styles.footerText}>
          {error ? (
            <Text nativeID={errorId} role="alert" style={styles.error}>
              {error}
            </Text>
          ) : hint ? (
            <Text style={styles.hint}>{hint}</Text>
          ) : null}
        </View>
        {maxLength != null ? (
          <Text style={styles.counter} accessibilityLabel={`${value.length} von ${maxLength} Zeichen`}>
            {value.length}/{maxLength}
          </Text>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  label: { ...typography.meta, fontWeight: '600', color: colors.text },
  input: {
    ...typography.input,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  focused: { borderColor: colors.accent },
  invalid: { borderColor: colors.danger },
  disabled: { backgroundColor: colors.disabledBg, color: colors.disabledText },
  footer: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  footerText: { flex: 1, minWidth: 0 },
  error: { ...typography.meta, color: colors.danger },
  hint: { ...typography.meta, color: colors.muted },
  counter: { ...typography.meta, color: colors.muted, fontVariant: ['tabular-nums'] },
});
