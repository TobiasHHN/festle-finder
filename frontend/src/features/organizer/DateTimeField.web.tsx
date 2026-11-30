import { useImperativeHandle, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MIN_TOUCH_TARGET, colors, radii, spacing, typography } from '../map/theme';
import type { DateTimeFieldProps } from './DateTimeField.types';

/** Web: native browser date/time picker. Value format "YYYY-MM-DDTHH:mm" (local). */
export default function DateTimeField({ label, value, onChange, error, testID, required, ref }: DateTimeFieldProps) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);
  const base = testID ?? label;
  const errorId = `${base}-error`;
  return (
    <View style={styles.wrap}>
      <label htmlFor={`${base}-input`} style={labelStyle}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={`${base}-input`}
        data-testid={testID}
        type="datetime-local"
        value={value}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          ...inputStyle,
          borderColor: error ? colors.danger : focused ? colors.accent : colors.border,
          outline: focused ? `2px solid ${colors.accent}` : 'none',
          outlineOffset: 1,
        }}
      />
      {error ? (
        <Text nativeID={errorId} role="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const labelStyle: CSSProperties = {
  fontSize: typography.meta.fontSize,
  lineHeight: `${typography.meta.lineHeight}px`,
  fontWeight: 600,
  color: colors.text,
};
const inputStyle: CSSProperties = {
  fontSize: typography.input.fontSize,
  minHeight: MIN_TOUCH_TARGET,
  boxSizing: 'border-box',
  padding: `${spacing.sm}px ${spacing.md}px`,
  borderRadius: radii.md,
  borderWidth: 1,
  borderStyle: 'solid',
  backgroundColor: colors.surface,
  color: colors.text,
  fontFamily: 'inherit',
};

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  error: { ...typography.meta, color: colors.danger },
});
