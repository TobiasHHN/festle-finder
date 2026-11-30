import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { MIN_TOUCH_TARGET, colors, focusRing, radii, spacing, typography } from '../features/map/theme';

export interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** 'radio' for single choice, 'button' (aria-pressed) for toggles/filters. */
  kind?: 'radio' | 'button';
  testID?: string;
}

/** Shared pill-shaped choice chip (organizer form; reused by admin lists). */
export function Chip({ label, selected, onPress, kind = 'radio', testID }: ChipProps) {
  return (
    <Pressable
      role={kind}
      accessibilityRole={kind}
      aria-checked={kind === 'radio' ? selected : undefined}
      aria-pressed={kind === 'button' ? selected : undefined}
      accessibilityState={kind === 'radio' ? { checked: selected } : { selected }}
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [
        styles.chip,
        hovered && !selected && styles.hover,
        selected && styles.on,
        focusRing(!!focused),
      ]}
    >
      <Text style={[styles.text, selected && styles.textOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  hover: { backgroundColor: colors.hover },
  on: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  text: { ...typography.body, color: colors.text },
  textOn: { color: colors.accent, fontWeight: '600' },
});
