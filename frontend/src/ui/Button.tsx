import React, { forwardRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { MIN_TOUCH_TARGET, colors, radii, spacing, typography } from '../features/map/theme';
import { focusVisibleRing } from './focusVisible';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'danger-ghost';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  /** Shows a spinner, keeps width, blocks presses, sets aria-busy. */
  loading?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}

interface Palette {
  bg: string;
  hover: string;
  pressed: string;
  fg: string;
  border: string;
}

const palettes: Record<ButtonVariant, Palette> = {
  primary: { bg: colors.accent, hover: colors.accentHover, pressed: colors.accentHover, fg: colors.accentText, border: colors.accent },
  danger: { bg: colors.danger, hover: colors.dangerHover, pressed: colors.dangerHover, fg: colors.accentText, border: colors.danger },
  secondary: { bg: colors.surface, hover: colors.hover, pressed: colors.pressed, fg: colors.text, border: colors.border },
  ghost: { bg: 'transparent', hover: colors.hover, pressed: colors.pressed, fg: colors.accent, border: 'transparent' },
  'danger-ghost': { bg: 'transparent', hover: colors.dangerSoft, pressed: colors.dangerSoft, fg: colors.danger, border: 'transparent' },
};

export interface PressState {
  pressed: boolean;
  hovered?: boolean;
  focused?: boolean;
}

const isGhost = (v: ButtonVariant) => v === 'ghost' || v === 'danger-ghost';

/** Shared container style (also used by LinkButton). */
export function buttonContainerStyle(
  variant: ButtonVariant,
  size: ButtonSize,
  { pressed, hovered }: PressState,
  disabledLook = false,
): ViewStyle[] {
  const p = palettes[variant];
  const ghost = isGhost(variant);
  return [
    styles.base,
    size === 'sm' ? styles.sm : null,
    {
      backgroundColor: disabledLook ? (ghost ? 'transparent' : colors.disabledBg) : pressed ? p.pressed : hovered ? p.hover : p.bg,
      borderColor: disabledLook ? (ghost ? 'transparent' : colors.border) : p.border,
    },
  ].filter(Boolean) as ViewStyle[];
}

export function buttonFocusStyle(focused?: boolean): ViewStyle {
  return focusVisibleRing(!!focused);
}

export function buttonLabelColor(variant: ButtonVariant, disabledLook = false): string {
  return disabledLook ? colors.disabledText : palettes[variant].fg;
}

export const buttonLabelStyles = StyleSheet.create({
  label: { ...typography.title, textAlign: 'center' },
  labelSm: { ...typography.body, fontWeight: '600', textAlign: 'center' },
});

export const Button = forwardRef<React.ComponentRef<typeof Pressable>, ButtonProps>(function Button(
  { label, onPress, variant = 'primary', size = 'md', disabled = false, loading = false, accessibilityLabel, testID, style },
  ref,
) {
  const inactive = disabled || loading;
  const disabledLook = disabled && !loading;
  const fg = buttonLabelColor(variant, disabledLook);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      aria-busy={loading}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={(s: PressState) => [...buttonContainerStyle(variant, size, s, disabledLook), style, buttonFocusStyle(s.focused)]}
    >
      <Text style={[size === 'sm' ? buttonLabelStyles.labelSm : buttonLabelStyles.label, { color: fg }, loading && styles.hidden]}>{label}</Text>
      {loading ? (
        <View style={styles.spinner} pointerEvents="none">
          <ActivityIndicator color={palettes[variant].fg} accessibilityLabel={'Wird geladen …'} />
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH_TARGET,
    minWidth: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sm: { paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  hidden: { opacity: 0 },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
